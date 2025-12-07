/**
 * Background Service Worker
 * 
 * Manages WebSocket connections and message routing between content scripts
 * and the backend server. Acts as a central message hub for the extension.
 */

// WebSocket connection instance
let wsConnection = null;
let reconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_DELAY = 3000;

// Current room state
let currentRoomId = null;
let userId = null;
let userName = null;
let isHost = false;
let isIntentionallyDisconnecting = false; // Flag to prevent reconnection on intentional disconnect

// Default backend URL (change this to your server URL)
const BACKEND_URL = 'ws://localhost:3001';
const HTTP_API_URL = BACKEND_URL.replace('ws://', 'http://').replace('wss://', 'https://');

/**
 * Initialize user identity on extension install
 */
chrome.runtime.onInstalled.addListener(async () => {
  const stored = await chrome.storage.sync.get(['userId', 'userName']);
  
  if (!stored.userId) {
    userId = generateUserId();
    userName = `User-${userId.slice(0, 4)}`;
    await chrome.storage.sync.set({ userId, userName });
  } else {
    userId = stored.userId;
    userName = stored.userName;
  }
});

// Initialize user on service worker startup
(async () => {
  const stored = await chrome.storage.sync.get(['userId', 'userName']);
  if (stored.userId) {
    userId = stored.userId;
    userName = stored.userName;
  }
})();

/**
 * Generate a random user ID
 */
function generateUserId() {
  return Math.random().toString(36).substring(2, 15) + 
         Math.random().toString(36).substring(2, 15);
}

/**
 * Connect to WebSocket server
 */
async function connectWebSocket(roomId, isHostUser = false) {
  // Close existing connection if open
  if (wsConnection) {
    if (wsConnection.readyState === WebSocket.OPEN || wsConnection.readyState === WebSocket.CONNECTING) {
      isIntentionallyDisconnecting = true; // Mark as intentional before closing
      wsConnection.close();
    }
    wsConnection = null;
  }

  const stored = await chrome.storage.sync.get(['userId', 'userName']);
  userId = stored.userId || generateUserId();
  userName = stored.userName || `User-${userId.slice(0, 4)}`;
  currentRoomId = roomId;
  isHost = isHostUser;
  isIntentionallyDisconnecting = false; // Reset flag
  reconnectAttempts = 0; // Reset reconnect attempts for new connection

  try {
    wsConnection = new WebSocket(`${BACKEND_URL}?roomId=${roomId}&userId=${userId}&userName=${encodeURIComponent(userName)}&isHost=${isHost}`);

    wsConnection.onopen = () => {
      console.log('[Background] WebSocket connected to room:', roomId);
      reconnectAttempts = 0;
      isIntentionallyDisconnecting = false;
      
      // Notify all tabs about connection
      broadcastToTabs({ type: 'ws-connected', roomId, userId, userName, isHost });
      
      // If host, send current URL to sync initial state
      if (isHost) {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          if (tabs[0] && tabs[0].url) {
            console.log('[Background] Host sending initial URL:', tabs[0].url);
            sendToServer({
              type: 'navigation',
              url: tabs[0].url,
              timestamp: Date.now()
            });
          }
        });
      }
    };

    wsConnection.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);
        console.log('[Background] Received message from server:', message.type);
        // Forward message to all content scripts
        broadcastToTabs(message);
      } catch (error) {
        console.error('[Background] Error parsing message:', error);
      }
    };

    wsConnection.onerror = (error) => {
      console.error('[Background] WebSocket error:', error);
      broadcastToTabs({ type: 'ws-error', error: 'Connection error' });
    };

    wsConnection.onclose = (event) => {
      console.log('[Background] WebSocket closed. Code:', event.code, 'Reason:', event.reason);
      const wasIntentional = isIntentionallyDisconnecting;
      const wasInRoom = currentRoomId === roomId; // Only reconnect if we're still trying to be in this room
      
      broadcastToTabs({ type: 'ws-disconnected' });
      
      // Only attempt reconnection if:
      // 1. It wasn't an intentional disconnect
      // 2. We're still supposed to be in this room
      // 3. We haven't exceeded max reconnect attempts
      if (!wasIntentional && wasInRoom && reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
        reconnectAttempts++;
        console.log(`[Background] Reconnecting to room ${roomId} (attempt ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})...`);
        setTimeout(() => {
          // Double-check we still want to be in this room before reconnecting
          if (currentRoomId === roomId && !isIntentionallyDisconnecting) {
            connectWebSocket(roomId, isHost);
          }
        }, RECONNECT_DELAY);
      } else if (wasIntentional) {
        console.log('[Background] Disconnect was intentional, not reconnecting');
      } else if (!wasInRoom) {
        console.log('[Background] Room changed, not reconnecting to old room');
      }
    };
  } catch (error) {
    console.error('[Background] Failed to connect:', error);
    broadcastToTabs({ type: 'ws-error', error: error.message });
  }
}

/**
 * Disconnect from WebSocket server
 */
function disconnectWebSocket() {
  isIntentionallyDisconnecting = true; // Mark as intentional disconnect
  if (wsConnection) {
    wsConnection.close();
    wsConnection = null;
  }
  currentRoomId = null;
  isHost = false;
  reconnectAttempts = 0; // Reset reconnect attempts
  broadcastToTabs({ type: 'ws-disconnected' });
}

/**
 * Send message to WebSocket server
 */
function sendToServer(message) {
  if (wsConnection && wsConnection.readyState === WebSocket.OPEN) {
    wsConnection.send(JSON.stringify(message));
    return true;
  }
  return false;
}

/**
 * Broadcast message to all content scripts in all tabs
 */
function broadcastToTabs(message) {
  chrome.tabs.query({}, (tabs) => {
    let sentCount = 0;
    tabs.forEach(tab => {
      // Only send to http/https pages (where content script is loaded)
      if (tab.url && (tab.url.startsWith('http://') || tab.url.startsWith('https://'))) {
        chrome.tabs.sendMessage(tab.id, message)
          .then(() => {
            sentCount++;
            console.log(`[Background] Message ${message.type} sent to tab ${tab.id}`);
          })
          .catch((err) => {
            // Tab might not have content script loaded yet, or page is still loading
            // This is normal, don't log as error
          });
      }
    });
    if (sentCount === 0 && tabs.length > 0) {
      console.warn('[Background] No tabs with content scripts to send message to');
    }
  });
}

/**
 * Handle messages from popup
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case 'create-room':
      // Create room via HTTP API, then connect
      fetch(`${HTTP_API_URL}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, userName })
      })
        .then(res => res.json())
        .then(data => {
          connectWebSocket(data.roomId, true);
          sendResponse({ success: true, roomId: data.roomId });
        })
        .catch(error => {
          sendResponse({ success: false, error: error.message });
        });
      return true; // Keep channel open for async response

    case 'join-room':
      connectWebSocket(message.roomId, false);
      sendResponse({ success: true });
      break;

    case 'leave-room':
      disconnectWebSocket();
      sendResponse({ success: true });
      break;

    case 'send-message':
      sendToServer(message.data);
      sendResponse({ success: true });
      break;

    case 'get-connection-status':
      sendResponse({
        connected: wsConnection && wsConnection.readyState === WebSocket.OPEN,
        roomId: currentRoomId,
        userId,
        userName,
        isHost
      });
      break;

    case 'request-url':
      // Non-host requesting current URL - if we're host, send it
      if (isHost && currentRoomId) {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          if (tabs[0] && tabs[0].url && (tabs[0].url.startsWith('http://') || tabs[0].url.startsWith('https://'))) {
            console.log('[Background] Sending current URL to new participant:', tabs[0].url);
            sendToServer({
              type: 'navigation',
              url: tabs[0].url,
              timestamp: Date.now()
            });
          }
        });
      }
      sendResponse({ success: true });
      break;

    default:
      sendResponse({ success: false, error: 'Unknown message type' });
  }
});

/**
 * Handle tab updates to sync navigation
 */
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  // Only sync when URL actually changes (not just loading state)
  if (changeInfo.url && isHost && currentRoomId && wsConnection && wsConnection.readyState === WebSocket.OPEN) {
    // Filter out chrome:// and extension:// URLs
    if (changeInfo.url.startsWith('http://') || changeInfo.url.startsWith('https://')) {
      console.log('[Background] Host navigated to:', changeInfo.url);
      sendToServer({
        type: 'navigation',
        url: changeInfo.url,
        timestamp: Date.now()
      });
    }
  }
});

/**
 * Handle tab activation to sync current URL
 */
chrome.tabs.onActivated.addListener((activeInfo) => {
  if (isHost && currentRoomId && wsConnection && wsConnection.readyState === WebSocket.OPEN) {
    chrome.tabs.get(activeInfo.tabId, (tab) => {
      if (tab && tab.url && (tab.url.startsWith('http://') || tab.url.startsWith('https://'))) {
        console.log('[Background] Host switched to tab with URL:', tab.url);
        sendToServer({
          type: 'navigation',
          url: tab.url,
          timestamp: Date.now()
        });
      }
    });
  }
});

