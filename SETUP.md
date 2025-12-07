# Quick Setup Guide

## Step 1: Install Backend Dependencies

```bash
npm install
```

## Step 2: Start the Backend Server

```bash
npm start
```

You should see:
```
🚀 Collaborative Browser Server running on port 3001
📡 WebSocket: ws://localhost:3001
🌐 HTTP API: http://localhost:3001
```

## Step 3: Load Extension in Chrome

1. Open Chrome
2. Go to `chrome://extensions/`
3. Enable **Developer mode** (top right toggle)
4. Click **Load unpacked**
5. Select this directory (`chrome-group`)

## Step 4: Test It!

1. Open two browser windows (or use two Chrome profiles)
2. In Window 1: Click extension icon → **Create Room** → Copy the Room ID
3. In Window 2: Click extension icon → Paste Room ID → **Join Room**
4. Navigate to any website (e.g., `https://example.com`)
5. Try typing in input fields, scrolling, and moving your mouse - you should see sync!

## Troubleshooting

### "Failed to create room" error
- Make sure the backend server is running (`npm start`)
- Check that port 3001 is not blocked by firewall

### Changes not syncing
- Verify both windows show "Connected" status in the popup
- Check browser console (F12) for errors
- Ensure you're on the same website in both windows

### Icons missing
- The extension works without icons, but you can create simple PNG files:
  - `icon16.png` (16x16)
  - `icon48.png` (48x48)  
  - `icon128.png` (128x128)
- Or remove icon references from `manifest.json`

## Next Steps

- Read `README.md` for detailed documentation
- Customize `BACKEND_URL` in `background.js` if using a remote server
- Add your own features following the architecture in the code comments

