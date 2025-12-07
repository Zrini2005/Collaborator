# Collaborative Browser Chrome Extension

A Chrome extension that enables real-time collaborative browsing, allowing multiple users to interact with the same website simultaneously. Users can see each other's cursors, share navigation, sync scroll positions, and collaborate on form inputs and editable content.

## Features

- **Room-based Collaboration**: Create or join rooms using a room ID
- **Real-time URL Sync**: When the host navigates, all participants follow
- **Scroll Synchronization**: Scroll positions are synchronized across all users
- **DOM Change Sync**: Input fields, textareas, and contenteditable elements sync in real-time
- **Cursor Tracking**: See other users' cursors with colored indicators and names
- **Click Indicators**: Visual feedback when other users click on the page
- **Security**: Automatically filters password fields and sensitive inputs from synchronization

## Architecture

### Extension Components

1. **Background Service Worker** (`background.js`): Manages WebSocket connections and routes messages between content scripts and the backend
2. **Content Script** (`contentScript.js`): Injected into web pages to track and sync DOM changes, scroll, cursors, and navigation
3. **Popup UI** (`popup.html/js/css`): Interface for creating/joining rooms and managing sync settings

### Backend Server

- **Node.js + Express**: HTTP API for room management
- **WebSocket (ws)**: Real-time message broadcasting between clients in the same room
- **In-memory Storage**: Rooms and client connections stored in memory (cleans up when empty)

## Installation

### 1. Install Backend Server

```bash
# Navigate to the project directory
cd chrome-group

# Install dependencies
npm install

# Start the server
npm start
```

The server will run on `http://localhost:3001` by default.

### 2. Load Extension in Chrome

1. Open Chrome and navigate to `chrome://extensions/`
2. Enable **Developer mode** (toggle in the top right)
3. Click **Load unpacked**
4. Select the project directory (`chrome-group`)
5. The extension should now appear in your extensions list

### 3. Configure Backend URL (if needed)

If your backend server is running on a different URL, update the `BACKEND_URL` constant in `background.js`:

```javascript
const BACKEND_URL = 'ws://localhost:3001'; // Change this if needed
```

## Usage

### Creating a Room

1. Click the extension icon in Chrome toolbar
2. Click **"Create Room"**
3. A room ID will be generated and displayed
4. Click **"Copy"** to share the room ID with others

### Joining a Room

1. Click the extension icon
2. Enter the room ID in the input field
3. Click **"Join Room"**
4. You'll be connected and can start collaborating

### Sync Settings

- **Follow host navigation**: Automatically navigate when the host changes URLs
- **Sync scroll position**: Synchronize scroll positions with other users
- **Share my edits**: Broadcast your input changes to others (disable for read-only mode)

## Testing with Multiple Users

### Option 1: Multiple Chrome Profiles

1. Create a new Chrome profile: `chrome://settings/manageProfile`
2. Install the extension in the new profile
3. Open the same website in both profiles
4. Create a room in one profile and join from the other

### Option 2: Multiple Browser Windows

1. Open Chrome in two separate windows
2. Install the extension (it works across windows)
3. Create a room in one window and join from the other

### Option 3: Different Devices

1. Ensure all devices are on the same network (or use a public server)
2. Update `BACKEND_URL` in `background.js` to point to your server's IP/domain
3. Install the extension on all devices
4. Create/join rooms as normal

## File Structure

```
chrome-group/
├── manifest.json          # Extension manifest (Manifest V3)
├── background.js          # Service worker for WebSocket management
├── contentScript.js      # Content script for DOM sync
├── popup.html            # Popup UI HTML
├── popup.css             # Popup UI styles
├── popup.js              # Popup UI logic
├── server.js             # Backend server (Node.js)
├── package.json          # Backend dependencies
└── README.md            # This file
```

## Security Considerations

- **Password Fields**: Automatically excluded from synchronization
- **Sensitive Inputs**: Credit card fields and similar inputs are filtered
- **Local Storage**: User IDs and names stored locally in `chrome.storage.sync`
- **No Data Persistence**: Server stores no data permanently; rooms are cleaned up when empty

⚠️ **Important**: This is a collaboration tool for trusted users. Do not use on sensitive websites or with untrusted participants.

## Development

### Adding New Event Types

To add new synchronization events:

1. **Content Script** (`contentScript.js`):
   - Add event listener for the new event
   - Create a message handler that sends to background:
     ```javascript
     sendToBackground('new-event-type', { /* data */ });
     ```

2. **Background** (`background.js`):
   - Messages are automatically forwarded to the server

3. **Server** (`server.js`):
   - Messages are automatically broadcast to all clients in the room

4. **Content Script** (receive):
   - Add a case in `handleMessage()` to apply remote changes:
     ```javascript
     case 'new-event-type':
       applyNewEventType(message);
       break;
     ```

### Backend API Endpoints

- `POST /api/rooms` - Create a new room
- `GET /api/rooms/:roomId` - Get room information
- `GET /health` - Server health check

### WebSocket Message Format

All messages follow this structure:

```javascript
{
  type: 'event-type',
  userId: 'user-id',
  userName: 'User Name',
  roomId: 'room-id',
  timestamp: 1234567890,
  // ... event-specific data
}
```

## Troubleshooting

### Extension not connecting

- Check that the backend server is running
- Verify `BACKEND_URL` in `background.js` matches your server
- Check browser console for errors (F12 → Console)

### Changes not syncing

- Ensure both users are in the same room
- Check that "Share my edits" is enabled
- Verify WebSocket connection status in the popup

### Cursors not showing

- Ensure the content script is loaded (check for errors in console)
- Verify other users are moving their mouse
- Check that the page allows content script injection

## License

MIT

## Contributing

This is a demonstration project. Feel free to extend it with additional features like:
- File upload synchronization
- Drawing/annotation tools
- Voice/video chat integration
- Persistent room history
- User authentication

