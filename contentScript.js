/**
 * Content Script
 * 
 * Injected into all web pages to:
 * - Track and sync DOM changes (inputs, textareas, contenteditable)
 * - Sync scroll position
 * - Track and render cursors
 * - Apply remote changes without triggering local events
 * - Sync URL navigation
 */

// State
let isConnected = false;
let roomId = null;
let userId = null;
let userName = null;
let isHost = false;
let isApplyingRemoteChange = false;
let syncSettings = {
  followNavigation: true,
  syncScroll: true,
  shareEdits: true
};

// Cursor tracking
let myCursor = { x: 0, y: 0 };
let remoteCursors = new Map(); // userId -> { x, y, userName, color }
let cursorColors = ['#FF6B6B', '#4ECDC4', '#45B7D1', '#FFA07A', '#98D8C8', '#F7DC6F', '#BB8FCE'];

// Throttle/debounce helpers
let scrollTimeout = null;
let cursorTimeout = null;
let lastScrollY = 0;
let lastScrollX = 0;

// DOM change tracking
let observedElements = new WeakMap();
let elementIdCounter = 0;

/**
 * Initialize content script
 */
async function init() {
  // Get user info from storage
  const result = await chrome.storage.sync.get(['userId', 'userName']);
  userId = result.userId;
  userName = result.userName || `User-${userId?.slice(0, 4) || 'Unknown'}`;

  // Listen for messages from background script
  chrome.runtime.onMessage.addListener(handleMessage);

  // Set up DOM observers
  setupDOMObservers();

  // Set up event listeners
  setupEventListeners();

  // Inject cursor overlay styles
  injectCursorStyles();

  console.log('[ContentScript] Initialized');
}

/**
 * Handle messages from background script
 */
function handleMessage(message, sender, sendResponse) {
  switch (message.type) {
    case 'ws-connected':
      isConnected = true;
      roomId = message.roomId;
      userId = message.userId;
      userName = message.userName;
      isHost = message.isHost;
      console.log('[ContentScript] Connected to room:', roomId, 'isHost:', isHost);
      
      // If not host, request current URL from host
      if (!isHost && syncSettings.followNavigation) {
        console.log('[ContentScript] Requesting current URL from host...');
        // Send directly to background, not through WebSocket
        chrome.runtime.sendMessage({ type: 'request-url' }).catch(err => {
          console.error('[ContentScript] Failed to request URL:', err);
        });
      }
      break;

    case 'ws-disconnected':
      isConnected = false;
      roomId = null;
      remoteCursors.clear();
      removeAllCursors();
      break;

    case 'ws-error':
      console.error('[ContentScript] WebSocket error:', message.error);
      break;

    case 'navigation':
      console.log('[ContentScript] Received navigation message:', message.url, 'isHost:', isHost, 'followNavigation:', syncSettings.followNavigation);
      if (!isHost && syncSettings.followNavigation && message.url) {
        console.log('[ContentScript] Applying navigation to:', message.url);
        applyNavigation(message.url);
      }
      break;

    case 'scroll':
      if (message.userId !== userId && syncSettings.syncScroll) {
        applyScroll(message.x, message.y);
      }
      break;

    case 'cursor-move':
      if (message.userId !== userId) {
        updateRemoteCursor(message.userId, message.x, message.y, message.userName);
      }
      break;
    
    case 'connected':
      // Server sent connection confirmation
      console.log('[ContentScript] Server confirmed connection');
      break;

    case 'dom-change':
      if (message.userId !== userId && syncSettings.shareEdits) {
        applyDOMChange(message);
      }
      break;

    case 'click':
      if (message.userId !== userId) {
        showClickIndicator(message.x, message.y, message.userName);
      }
      break;

    case 'sync-settings':
      syncSettings = { ...syncSettings, ...message.settings };
      break;

    case 'participants':
      // Update UI if needed
      break;

    default:
      console.log('[ContentScript] Unknown message type:', message.type);
  }
}

/**
 * Send message to background script
 */
function sendToBackground(type, data) {
  chrome.runtime.sendMessage({
    type: 'send-message',
    data: { type, ...data, userId, userName, roomId, timestamp: Date.now() }
  }).catch(err => console.error('[ContentScript] Failed to send message:', err));
}

/**
 * Setup DOM mutation observer and event listeners
 */
function setupDOMObservers() {
  // Observe input, textarea, and contenteditable elements
  const observer = new MutationObserver((mutations) => {
    if (isApplyingRemoteChange) return;

    mutations.forEach(mutation => {
      mutation.addedNodes.forEach(node => {
        if (node.nodeType === 1) { // Element node
          observeElement(node);
        }
      });
    });
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true
  });

  // Observe existing elements
  observeElement(document.body);
}

/**
 * Observe an element and its children for input changes
 */
function observeElement(element) {
  if (observedElements.has(element)) return;

  // Find all input elements within
  const inputs = element.querySelectorAll ? element.querySelectorAll('input, textarea, [contenteditable="true"]') : [];
  const isInput = element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || 
                  element.contentEditable === 'true';

  if (isInput) {
    setupInputListener(element);
    observedElements.set(element, true);
  }

  inputs.forEach(input => {
    if (!observedElements.has(input)) {
      setupInputListener(input);
      observedElements.set(input, true);
    }
  });
}

/**
 * Setup input change listener for an element
 */
function setupInputListener(element) {
  // Skip password and sensitive fields
  if (isSensitiveField(element)) return;

  const selector = generateSelector(element);

  // Input event
  element.addEventListener('input', (e) => {
    if (isApplyingRemoteChange || !syncSettings.shareEdits) return;
    handleInputChange(element, selector, 'input');
  }, true);

  // Change event
  element.addEventListener('change', (e) => {
    if (isApplyingRemoteChange || !syncSettings.shareEdits) return;
    handleInputChange(element, selector, 'change');
  }, true);
}

/**
 * Check if field is sensitive (password, credit card, etc.)
 */
function isSensitiveField(element) {
  if (element.type === 'password') return true;
  if (element.type === 'email' && element.name?.toLowerCase().includes('password')) return true;
  if (element.autocomplete?.includes('credit-card') || 
      element.autocomplete?.includes('cc-')) return true;
  if (element.name?.toLowerCase().includes('credit') || 
      element.name?.toLowerCase().includes('card')) return true;
  return false;
}

/**
 * Handle input change event
 */
function handleInputChange(element, selector, eventType) {
  let value;
  
  if (element.contentEditable === 'true') {
    value = element.innerHTML;
  } else {
    value = element.value;
  }

  sendToBackground('dom-change', {
    eventType,
    selector,
    value,
    tagName: element.tagName.toLowerCase(),
    type: element.type || null
  });
}

/**
 * Apply remote DOM change
 */
function applyDOMChange(message) {
  try {
    isApplyingRemoteChange = true;
    const element = document.querySelector(message.selector);
    
    if (!element) {
      console.warn('[ContentScript] Element not found:', message.selector);
      return;
    }

    if (element.contentEditable === 'true') {
      element.innerHTML = message.value;
    } else {
      element.value = message.value;
    }

    // Trigger change event if needed
    if (message.eventType === 'change') {
      element.dispatchEvent(new Event('change', { bubbles: true }));
    }

    // Move cursor to end
    if (element.setSelectionRange) {
      element.setSelectionRange(message.value.length, message.value.length);
    }
  } catch (error) {
    console.error('[ContentScript] Error applying DOM change:', error);
  } finally {
    setTimeout(() => {
      isApplyingRemoteChange = false;
    }, 100);
  }
}

/**
 * Generate a robust CSS selector for an element
 */
function generateSelector(element) {
  // Try to use existing ID
  if (element.id) {
    return `#${element.id}`;
  }

  // Assign a data attribute if not present
  if (!element.dataset.collabId) {
    element.dataset.collabId = `collab-${++elementIdCounter}`;
  }

  // Build selector with data attribute
  const path = [];
  let current = element;

  while (current && current !== document.body) {
    let selector = current.tagName.toLowerCase();
    
    if (current.dataset.collabId) {
      selector += `[data-collab-id="${current.dataset.collabId}"]`;
      path.unshift(selector);
      break;
    }

    if (current.id) {
      selector += `#${current.id}`;
      path.unshift(selector);
      break;
    }

    if (current.className) {
      const classes = Array.from(current.classList)
        .filter(c => !c.startsWith('collab-'))
        .slice(0, 2)
        .join('.');
      if (classes) {
        selector += `.${classes}`;
      }
    }

    // Add nth-child if needed for uniqueness
    const siblings = Array.from(current.parentElement?.children || []);
    const index = siblings.indexOf(current);
    if (siblings.length > 1) {
      selector += `:nth-child(${index + 1})`;
    }

    path.unshift(selector);
    current = current.parentElement;
  }

  return path.join(' > ');
}

/**
 * Setup event listeners for scroll, mouse, click
 */
function setupEventListeners() {
  // Scroll tracking
  window.addEventListener('scroll', () => {
    if (!isConnected || !syncSettings.syncScroll) return;
    
    clearTimeout(scrollTimeout);
    scrollTimeout = setTimeout(() => {
      const x = window.scrollX || document.documentElement.scrollLeft;
      const y = window.scrollY || document.documentElement.scrollTop;
      
      // Only send if scroll changed significantly
      if (Math.abs(x - lastScrollX) > 10 || Math.abs(y - lastScrollY) > 10) {
        lastScrollX = x;
        lastScrollY = y;
        sendToBackground('scroll', { x, y });
      }
    }, 100);
  }, { passive: true });

  // Cursor tracking
  document.addEventListener('mousemove', (e) => {
    if (!isConnected) return;
    
    myCursor.x = e.clientX;
    myCursor.y = e.clientY;

    clearTimeout(cursorTimeout);
    cursorTimeout = setTimeout(() => {
      sendToBackground('cursor-move', {
        x: e.clientX + window.scrollX,
        y: e.clientY + window.scrollY
      });
    }, 50);
  }, { passive: true });

  // Click tracking
  document.addEventListener('click', (e) => {
    if (!isConnected || isApplyingRemoteChange) return;
    
    sendToBackground('click', {
      x: e.clientX + window.scrollX,
      y: e.clientY + window.scrollY
    });
  }, true);
}

/**
 * Apply remote scroll
 */
function applyScroll(x, y) {
  window.scrollTo({
    left: x,
    top: y,
    behavior: 'smooth'
  });
  lastScrollX = x;
  lastScrollY = y;
}

/**
 * Apply remote navigation
 */
function applyNavigation(url) {
  try {
    const currentUrl = window.location.href;
    // Normalize URLs for comparison (remove trailing slashes, etc.)
    const normalizedCurrent = currentUrl.replace(/\/$/, '');
    const normalizedNew = url.replace(/\/$/, '');
    
    if (normalizedCurrent !== normalizedNew) {
      console.log('[ContentScript] Navigating from', currentUrl, 'to', url);
      window.location.href = url;
    } else {
      console.log('[ContentScript] Already on target URL, skipping navigation');
    }
  } catch (error) {
    console.error('[ContentScript] Error applying navigation:', error);
  }
}

/**
 * Update remote cursor position
 */
function updateRemoteCursor(remoteUserId, x, y, remoteUserName) {
  const color = getCursorColor(remoteUserId);
  remoteCursors.set(remoteUserId, { x, y, userName: remoteUserName, color });
  renderCursors();
}

/**
 * Get consistent color for a user
 */
function getCursorColor(userId) {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) {
    hash = userId.charCodeAt(i) + ((hash << 5) - hash);
  }
  return cursorColors[Math.abs(hash) % cursorColors.length];
}

/**
 * Render all remote cursors
 */
function renderCursors() {
  // Remove existing cursors
  removeAllCursors();

  // Create cursor elements
  remoteCursors.forEach((cursor, userId) => {
    const cursorEl = document.createElement('div');
    cursorEl.className = 'collab-cursor';
    cursorEl.id = `cursor-${userId}`;
    cursorEl.style.cssText = `
      position: absolute;
      left: ${cursor.x}px;
      top: ${cursor.y}px;
      width: 20px;
      height: 20px;
      border-radius: 50%;
      background-color: ${cursor.color};
      border: 2px solid white;
      box-shadow: 0 2px 4px rgba(0,0,0,0.2);
      pointer-events: none;
      z-index: 999999;
      transform: translate(-50%, -50%);
    `;

    // Add label
    const label = document.createElement('div');
    label.className = 'collab-cursor-label';
    label.textContent = cursor.userName;
    label.style.cssText = `
      position: absolute;
      top: 25px;
      left: 50%;
      transform: translateX(-50%);
      background-color: ${cursor.color};
      color: white;
      padding: 2px 6px;
      border-radius: 3px;
      font-size: 11px;
      white-space: nowrap;
      pointer-events: none;
    `;
    cursorEl.appendChild(label);

    document.body.appendChild(cursorEl);
  });
}

/**
 * Remove all cursor elements
 */
function removeAllCursors() {
  document.querySelectorAll('.collab-cursor').forEach(el => el.remove());
}

/**
 * Show click indicator
 */
function showClickIndicator(x, y, userName) {
  const indicator = document.createElement('div');
  indicator.className = 'collab-click-indicator';
  indicator.style.cssText = `
    position: absolute;
      left: ${x}px;
      top: ${y}px;
      width: 40px;
      height: 40px;
      border-radius: 50%;
      border: 3px solid #4ECDC4;
      pointer-events: none;
      z-index: 999998;
      transform: translate(-50%, -50%);
      animation: collab-click-pulse 0.6s ease-out;
  `;
  document.body.appendChild(indicator);

  setTimeout(() => indicator.remove(), 600);
}

/**
 * Inject cursor styles
 */
function injectCursorStyles() {
  const style = document.createElement('style');
  style.textContent = `
    @keyframes collab-click-pulse {
      0% {
        transform: translate(-50%, -50%) scale(0.8);
        opacity: 1;
      }
      100% {
        transform: translate(-50%, -50%) scale(2);
        opacity: 0;
      }
    }
  `;
  document.head.appendChild(style);
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}

