/**
 * Collaborative Browser Backend Server
 * 
 * Node.js server using Express for HTTP API and WebSocket (ws) for real-time communication.
 * 
 * Architecture:
 * - Rooms: Each room has a unique ID and stores connected clients
 * - WebSocket: Handles real-time message broadcasting between clients in the same room
 * - HTTP API: Handles room creation
 * 
 * Message Types:
 * - navigation: URL change from host
 * - scroll: Scroll position update
 * - cursor-move: Mouse cursor position
 * - dom-change: DOM element change (input, textarea, contenteditable)
 * - click: Click event indicator
 * - participants: List of users in room
 */

const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const { v4: uuidv4 } = require('uuid');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// In-memory room storage
// Structure: { roomId: { clients: Set<WebSocket>, hostId: string, createdAt: Date } }
const rooms = new Map();

// Client metadata: { ws: WebSocket, userId: string, userName: string, roomId: string, isHost: boolean }
const clients = new Map();

// Middleware
app.use(express.json());
app.use(express.static('public')); // Optional: serve static files

// CORS headers for extension
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

/**
 * HTTP API: Create a new room
 */
app.post('/api/rooms', (req, res) => {
  const { userId, userName } = req.body;
  const roomId = uuidv4().substring(0, 8); // Short room ID
  
  // Create room
  rooms.set(roomId, {
    clients: new Set(),
    hostId: userId,
    createdAt: new Date()
  });
  
  console.log(`[HTTP] Room created: ${roomId} by ${userName} (${userId})`);
  
  res.json({
    success: true,
    roomId,
    message: 'Room created successfully'
  });
});

/**
 * HTTP API: Get room info
 */
app.get('/api/rooms/:roomId', (req, res) => {
  const { roomId } = req.params;
  const room = rooms.get(roomId);
  
  if (!room) {
    return res.status(404).json({ success: false, error: 'Room not found' });
  }
  
  const participants = Array.from(room.clients)
    .map(ws => {
      const client = Array.from(clients.values()).find(c => c.ws === ws);
      return client ? { userId: client.userId, userName: client.userName, isHost: client.isHost } : null;
    })
    .filter(Boolean);
  
  res.json({
    success: true,
    roomId,
    hostId: room.hostId,
    participantCount: participants.length,
    participants
  });
});

/**
 * WebSocket connection handler
 */
wss.on('connection', (ws, req) => {
  // Parse query parameters
  const url = new URL(req.url, `http://${req.headers.host}`);
  const roomId = url.searchParams.get('roomId');
  const userId = url.searchParams.get('userId');
  const userName = decodeURIComponent(url.searchParams.get('userName') || 'Unknown');
  const isHost = url.searchParams.get('isHost') === 'true';
  
  if (!roomId || !userId) {
    console.error('[WS] Missing roomId or userId');
    ws.close(1008, 'Missing roomId or userId');
    return;
  }
  
  // Check if room exists (or create it if host)
  let room = rooms.get(roomId);
  if (!room) {
    if (isHost) {
      // Host can create room on connection
      room = {
        clients: new Set(),
        hostId: userId,
        createdAt: new Date()
      };
      rooms.set(roomId, room);
      console.log(`[WS] Room ${roomId} created by host ${userName}`);
    } else {
      console.error(`[WS] Room ${roomId} not found`);
      ws.close(1008, 'Room not found');
      return;
    }
  }
  
  // Store client metadata
  const clientInfo = { ws, userId, userName, roomId, isHost };
  clients.set(ws, clientInfo);
  
  // Add client to room
  room.clients.add(ws);
  
  console.log(`[WS] ${userName} (${userId}) connected to room ${roomId}. Total: ${room.clients.size}`);
  
  // Send welcome message
  ws.send(JSON.stringify({
    type: 'connected',
    roomId,
    userId,
    userName,
    isHost
  }));
  
  // Broadcast participant update
  broadcastToRoom(roomId, {
    type: 'participants',
    participants: getRoomParticipants(roomId)
  }, ws); // Exclude sender
  
  /**
   * Handle incoming messages
   */
  ws.on('message', (data) => {
    try {
      const message = JSON.parse(data.toString());
      
      // Add sender info if not present
      if (!message.userId) {
        message.userId = userId;
        message.userName = userName;
      }
      
      // Broadcast to all other clients in the room
      broadcastToRoom(roomId, message, ws);
      
      // Log for debugging (optional)
      if (message.type !== 'cursor-move') { // Don't log cursor moves (too frequent)
        console.log(`[WS] ${userName} → ${message.type} in room ${roomId}`);
      }
    } catch (error) {
      console.error('[WS] Error parsing message:', error);
    }
  });
  
  /**
   * Handle client disconnect
   */
  ws.on('close', () => {
    const clientInfo = clients.get(ws);
    if (!clientInfo) return;
    
    const { roomId: clientRoomId, userName: clientUserName } = clientInfo;
    const clientRoom = rooms.get(clientRoomId);
    
    if (clientRoom) {
      clientRoom.clients.delete(ws);
      
      console.log(`[WS] ${clientUserName} disconnected from room ${clientRoomId}. Remaining: ${clientRoom.clients.size}`);
      
      // Broadcast participant update
      broadcastToRoom(clientRoomId, {
        type: 'participants',
        participants: getRoomParticipants(clientRoomId)
      });
      
      // Clean up empty rooms
      if (clientRoom.clients.size === 0) {
        rooms.delete(clientRoomId);
        console.log(`[WS] Room ${clientRoomId} deleted (empty)`);
      }
    }
    
    clients.delete(ws);
  });
  
  /**
   * Handle errors
   */
  ws.on('error', (error) => {
    console.error(`[WS] Error for ${userName}:`, error);
  });
});

/**
 * Broadcast message to all clients in a room (except sender)
 */
function broadcastToRoom(roomId, message, excludeWs = null) {
  const room = rooms.get(roomId);
  if (!room) return;
  
  const messageStr = JSON.stringify(message);
  
  room.clients.forEach((clientWs) => {
    if (clientWs !== excludeWs && clientWs.readyState === WebSocket.OPEN) {
      try {
        clientWs.send(messageStr);
      } catch (error) {
        console.error('[WS] Error sending message:', error);
      }
    }
  });
}

/**
 * Get list of participants in a room
 */
function getRoomParticipants(roomId) {
  const room = rooms.get(roomId);
  if (!room) return [];
  
  return Array.from(room.clients)
    .map(ws => {
      const client = clients.get(ws);
      return client ? {
        userId: client.userId,
        userName: client.userName,
        isHost: client.isHost
      } : null;
    })
    .filter(Boolean);
}

/**
 * Cleanup: Remove empty rooms periodically
 */
setInterval(() => {
  const now = Date.now();
  const MAX_ROOM_AGE = 24 * 60 * 60 * 1000; // 24 hours
  
  for (const [roomId, room] of rooms.entries()) {
    if (room.clients.size === 0) {
      const age = now - room.createdAt.getTime();
      if (age > MAX_ROOM_AGE) {
        rooms.delete(roomId);
        console.log(`[Cleanup] Deleted old room ${roomId}`);
      }
    }
  }
}, 60 * 60 * 1000); // Run every hour

/**
 * Health check endpoint
 */
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    rooms: rooms.size,
    totalClients: clients.size,
    timestamp: new Date().toISOString()
  });
});

/**
 * Start server
 */
const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`\n🚀 Collaborative Browser Server running on port ${PORT}`);
  console.log(`📡 WebSocket: ws://localhost:${PORT}`);
  console.log(`🌐 HTTP API: http://localhost:${PORT}\n`);
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully...');
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

