/**
 * Popup UI Script
 * 
 * Handles the popup interface for creating/joining rooms,
 * managing sync settings, and displaying connection status.
 */

let currentRoomId = null;
let isHost = false;
let participants = [];

// DOM elements
const statusEl = document.getElementById('status');
const statusTextEl = statusEl.querySelector('.status-text');
const roomInfoEl = document.getElementById('roomInfo');
const roomIdDisplayEl = document.getElementById('roomIdDisplay');
const userNameDisplayEl = document.getElementById('userNameDisplay');
const hostBadgeEl = document.getElementById('hostBadge');
const roomControlsEl = document.getElementById('roomControls');
const participantsSectionEl = document.getElementById('participantsSection');
const participantsListEl = document.getElementById('participantsList');
const syncSettingsEl = document.getElementById('syncSettings');
const leaveSectionEl = document.getElementById('leaveSection');
const loadingEl = document.getElementById('loading');

const createRoomBtn = document.getElementById('createRoom');
const joinRoomBtn = document.getElementById('joinRoom');
const roomIdInputEl = document.getElementById('roomIdInput');
const leaveRoomBtn = document.getElementById('leaveRoom');
const copyRoomIdBtn = document.getElementById('copyRoomId');

const followNavigationCheckbox = document.getElementById('followNavigation');
const syncScrollCheckbox = document.getElementById('syncScroll');
const shareEditsCheckbox = document.getElementById('shareEdits');

/**
 * Initialize popup
 */
async function init() {
  // Load user info
  const result = await chrome.storage.sync.get(['userName']);
  if (result.userName) {
    userNameDisplayEl.textContent = result.userName;
  }

  // Check connection status
  checkConnectionStatus();

  // Set up event listeners
  createRoomBtn.addEventListener('click', handleCreateRoom);
  joinRoomBtn.addEventListener('click', handleJoinRoom);
  leaveRoomBtn.addEventListener('click', handleLeaveRoom);
  copyRoomIdBtn.addEventListener('click', handleCopyRoomId);
  
  followNavigationCheckbox.addEventListener('change', updateSyncSettings);
  syncScrollCheckbox.addEventListener('change', updateSyncSettings);
  shareEditsCheckbox.addEventListener('change', updateSyncSettings);

  // Allow Enter key to join room
  roomIdInputEl.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      handleJoinRoom();
    }
  });

  // Poll for connection status updates
  setInterval(checkConnectionStatus, 2000);
}

/**
 * Check current connection status
 */
async function checkConnectionStatus() {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'get-connection-status' });
    
    if (response.connected) {
      updateUIForConnected(response.roomId, response.userId, response.userName, response.isHost);
    } else {
      updateUIForDisconnected();
    }
  } catch (error) {
    console.error('Error checking connection status:', error);
    updateUIForDisconnected();
  }
}

/**
 * Update UI for connected state
 */
function updateUIForConnected(roomId, userId, userName, host) {
  currentRoomId = roomId;
  isHost = host;
  
  statusEl.className = 'status connected';
  statusTextEl.textContent = 'Connected';
  
  roomInfoEl.classList.remove('hidden');
  roomIdDisplayEl.value = roomId;
  userNameDisplayEl.textContent = userName;
  
  if (host) {
    hostBadgeEl.classList.remove('hidden');
  } else {
    hostBadgeEl.classList.add('hidden');
  }
  
  roomControlsEl.classList.add('hidden');
  syncSettingsEl.classList.remove('hidden');
  leaveSectionEl.classList.remove('hidden');
  loadingEl.classList.add('hidden');
}

/**
 * Update UI for disconnected state
 */
function updateUIForDisconnected() {
  currentRoomId = null;
  isHost = false;
  
  statusEl.className = 'status disconnected';
  statusTextEl.textContent = 'Disconnected';
  
  roomInfoEl.classList.add('hidden');
  roomControlsEl.classList.remove('hidden');
  participantsSectionEl.classList.add('hidden');
  syncSettingsEl.classList.add('hidden');
  leaveSectionEl.classList.add('hidden');
  loadingEl.classList.add('hidden');
}

/**
 * Handle create room
 */
async function handleCreateRoom() {
  createRoomBtn.disabled = true;
  loadingEl.classList.remove('hidden');
  
  try {
    const response = await chrome.runtime.sendMessage({ type: 'create-room' });
    
    if (response.success) {
      // UI will update via checkConnectionStatus
      setTimeout(checkConnectionStatus, 500);
    } else {
      alert('Failed to create room: ' + (response.error || 'Unknown error'));
      loadingEl.classList.add('hidden');
    }
  } catch (error) {
    console.error('Error creating room:', error);
    alert('Failed to create room: ' + error.message);
    loadingEl.classList.add('hidden');
  } finally {
    createRoomBtn.disabled = false;
  }
}

/**
 * Handle join room
 */
async function handleJoinRoom() {
  const roomId = roomIdInputEl.value.trim();
  
  if (!roomId) {
    alert('Please enter a room ID');
    return;
  }
  
  joinRoomBtn.disabled = true;
  loadingEl.classList.remove('hidden');
  
  try {
    const response = await chrome.runtime.sendMessage({ 
      type: 'join-room', 
      roomId: roomId 
    });
    
    if (response.success) {
      roomIdInputEl.value = '';
      setTimeout(checkConnectionStatus, 500);
    } else {
      alert('Failed to join room: ' + (response.error || 'Unknown error'));
      loadingEl.classList.add('hidden');
    }
  } catch (error) {
    console.error('Error joining room:', error);
    alert('Failed to join room: ' + error.message);
    loadingEl.classList.add('hidden');
  } finally {
    joinRoomBtn.disabled = false;
  }
}

/**
 * Handle leave room
 */
async function handleLeaveRoom() {
  if (!confirm('Are you sure you want to leave the room?')) {
    return;
  }
  
  try {
    await chrome.runtime.sendMessage({ type: 'leave-room' });
    updateUIForDisconnected();
  } catch (error) {
    console.error('Error leaving room:', error);
    alert('Failed to leave room: ' + error.message);
  }
}

/**
 * Handle copy room ID
 */
function handleCopyRoomId() {
  roomIdDisplayEl.select();
  document.execCommand('copy');
  
  // Visual feedback
  const originalText = copyRoomIdBtn.textContent;
  copyRoomIdBtn.textContent = 'Copied!';
  copyRoomIdBtn.style.background = '#4caf50';
  
  setTimeout(() => {
    copyRoomIdBtn.textContent = originalText;
    copyRoomIdBtn.style.background = '';
  }, 2000);
}

/**
 * Update sync settings
 */
function updateSyncSettings() {
  const settings = {
    followNavigation: followNavigationCheckbox.checked,
    syncScroll: syncScrollCheckbox.checked,
    shareEdits: shareEditsCheckbox.checked
  };
  
  // Send to background script to forward to content scripts
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs[0]) {
      chrome.tabs.sendMessage(tabs[0].id, {
        type: 'sync-settings',
        settings
      }).catch(() => {
        // Content script might not be loaded yet
      });
    }
  });
}

// Initialize on load
document.addEventListener('DOMContentLoaded', init);

