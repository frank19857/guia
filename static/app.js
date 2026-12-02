const PIECE_SYMBOLS = {
  P: "♙",
  N: "♘",
  B: "♗",
  R: "♖",
  Q: "♕",
  K: "♔",
  p: "♟",
  n: "♞",
  b: "♝",
  r: "♜",
  q: "♛",
  k: "♚",
};

const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];

const loginScreenEl = document.getElementById("login-screen");
const gameScreenEl = document.getElementById("game-screen");
const authFormEl = document.getElementById("auth-form");
const authUsernameEl = document.getElementById("auth-username");
const authPasswordEl = document.getElementById("auth-password");
const authErrorEl = document.getElementById("auth-error");
const registerBtnEl = document.getElementById("register-btn");
const currentUserEl = document.getElementById("current-user");
const logoutBtnEl = document.getElementById("logout-btn");

const boardEl = document.getElementById("board");
const roomInput = document.getElementById("room-input");
const joinBtn = document.getElementById("join-btn");
const resetBtn = document.getElementById("reset-btn");
const playerColorEl = document.getElementById("player-color");
const turnIndicatorEl = document.getElementById("turn-indicator");
const playersCountEl = document.getElementById("players-count");
const gameStatusEl = document.getElementById("game-status");
const messageBarEl = document.getElementById("message-bar");
const presenceWhiteEl = document.getElementById("presence-white");
const presenceWhiteTextEl = document.getElementById("presence-white-text");
const presenceBlackEl = document.getElementById("presence-black");
const presenceBlackTextEl = document.getElementById("presence-black-text");
const chatMessagesEl = document.getElementById("chat-messages");
const chatFormEl = document.getElementById("chat-form");
const chatInputEl = document.getElementById("chat-input");
const chatSendBtnEl = document.getElementById("chat-send-btn");
const emojiBarEl = document.getElementById("emoji-bar");
const moveHistoryEl = document.getElementById("move-history");
const capturedWhiteEl = document.getElementById("captured-white");
const capturedBlackEl = document.getElementById("captured-black");
const soundBtnEl = document.getElementById("sound-btn");
const resignBtnEl = document.getElementById("resign-btn");
const promotionModalEl = document.getElementById("promotion-modal");
const camBtnEl = document.getElementById("cam-btn");
const localVideoEl = document.getElementById("local-video");
const remoteVideoEl = document.getElementById("remote-video");
const boardThemeEl = document.getElementById("board-theme");

const BOARD_THEMES = {
  classic: { light: "#f0d9b5", dark: "#b58863" },
  green: { light: "#eeeed2", dark: "#769656" },
  blue: { light: "#dee3e6", dark: "#8ca2ad" },
  slate: { light: "#cbd5e1", dark: "#475569" },
};

function applyBoardTheme(themeKey) {
  const theme = BOARD_THEMES[themeKey] || BOARD_THEMES.classic;
  document.documentElement.style.setProperty("--light-sq", theme.light);
  document.documentElement.style.setProperty("--dark-sq", theme.dark);
  localStorage.setItem("chess_board_theme", themeKey);
}

let ws = null;
let myColor = null;
let myUsername = null;
let currentState = null;
let selectedSquare = null;
let soundEnabled = true;
let pendingPromotion = null;
let audioCtx = null;
let localStream = null;
let peerConnection = null;

const RTC_CONFIG = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
};

function createPeerConnection() {
  if (peerConnection) return peerConnection;
  const pc = new RTCPeerConnection(RTC_CONFIG);

  if (localStream) {
    for (const track of localStream.getTracks()) {
      pc.addTrack(track, localStream);
    }
  }

  pc.ontrack = (event) => {
    if (remoteVideoEl.srcObject !== event.streams[0]) {
      remoteVideoEl.srcObject = event.streams[0];
    }
  };

  pc.onicecandidate = (event) => {
    if (event.candidate && ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "webrtc-ice", candidate: event.candidate }));
    }
  };

  peerConnection = pc;
  return pc;
}

async function startCamera() {
  if (localStream) {
    stopCamera();
    return;
  }
  try {
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    } catch {
      localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    }
    localVideoEl.srcObject = localStream;
    camBtnEl.textContent = "⏹️ Apagar cámara";

    const pc = createPeerConnection();
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "webrtc-offer", sdp: offer }));
    }
  } catch {
    setMessage("No se pudo acceder a la cámara web (revisa los permisos del navegador).");
  }
}

function stopCamera() {
  if (localStream) {
    for (const track of localStream.getTracks()) {
      track.stop();
    }
    localStream = null;
  }
  localVideoEl.srcObject = null;
  remoteVideoEl.srcObject = null;
  if (peerConnection) {
    peerConnection.close();
    peerConnection = null;
  }
  camBtnEl.textContent = "📹 Activar cámara";
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "webrtc-hangup" }));
  }
}

function playTone(freq, duration = 0.08, type = "sine") {
  if (!soundEnabled) return;
  try {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
  } catch {
    // Ignore audio errors if blocked by browser policy
  }
}

function setMessage(text) {
  messageBarEl.textContent = text || "";
}

function parseFenBoard(fen) {
  const placement = fen.split(" ")[0];
  const rows = placement.split("/");
  const grid = {};
  for (let r = 0; r < 8; r++) {
    let fileIdx = 0;
    const rank = 8 - r;
    for (const ch of rows[r]) {
      if (ch >= "1" && ch <= "8") {
        fileIdx += Number(ch);
      } else {
        const sq = `${FILES[fileIdx]}${rank}`;
        grid[sq] = ch;
        fileIdx += 1;
      }
    }
  }
  return grid;
}

function isMyPiece(pieceChar) {
  if (!pieceChar || !myColor) return false;
  const isWhite = pieceChar === pieceChar.toUpperCase();
  return (myColor === "white" && isWhite) || (myColor === "black" && !isWhite);
}

function isMyTurn() {
  return currentState && myColor && currentState.turn === myColor;
}

function getLegalTargetsFor(fromSq) {
  if (!currentState || !currentState.legal_moves) return [];
  const targets = new Set();
  for (const uci of currentState.legal_moves) {
    if (uci.startsWith(fromSq)) {
      targets.add(uci.slice(2, 4));
    }
  }
  return Array.from(targets);
}

function sendMove(fromSq, toSq, promotion = "") {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const payload = { type: "move", from: fromSq, to: toSq };
  if (promotion) payload.promotion = promotion;
  ws.send(JSON.stringify(payload));
}

function tryMove(fromSq, toSq) {
  if (!currentState || !currentState.legal_moves) return;
  const promoMoves = currentState.legal_moves.filter(
    (uci) => uci.startsWith(fromSq + toSq) && uci.length === 5
  );
  if (promoMoves.length > 0) {
    pendingPromotion = { from: fromSq, to: toSq };
    promotionModalEl.classList.remove("hidden");
    return;
  }
  sendMove(fromSq, toSq);
}

function handleSquareClick(sq, grid) {
  if (!currentState || currentState.status === "checkmate" || currentState.status === "stalemate" || currentState.status === "draw") {
    return;
  }
  if (!isMyTurn()) {
    setMessage("Espera tu turno.");
    return;
  }

  setMessage("");
  const piece = grid[sq];

  if (selectedSquare) {
    if (selectedSquare === sq) {
      selectedSquare = null;
      renderBoard();
      return;
    }

    const legalTargets = getLegalTargetsFor(selectedSquare);
    if (legalTargets.includes(sq)) {
      tryMove(selectedSquare, sq);
      selectedSquare = null;
      return;
    }

    if (isMyPiece(piece)) {
      selectedSquare = sq;
      renderBoard();
      return;
    }

    selectedSquare = null;
    renderBoard();
    return;
  }

  if (isMyPiece(piece)) {
    selectedSquare = sq;
    renderBoard();
  }
}

function renderBoard() {
  boardEl.innerHTML = "";
  if (!currentState) return;

  const grid = parseFenBoard(currentState.fen);
  const legalTargets = selectedSquare ? getLegalTargetsFor(selectedSquare) : [];
  const flipped = myColor === "black";

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const rank = flipped ? row + 1 : 8 - row;
      const fileIdx = flipped ? 7 - col : col;
      const sq = `${FILES[fileIdx]}${rank}`;
      const isLight = (fileIdx + rank) % 2 !== 0;

      const sqEl = document.createElement("div");
      sqEl.className = `square ${isLight ? "light" : "dark"}`;
      sqEl.dataset.square = sq;

      if (col === 0) {
        const rankLabel = document.createElement("span");
        rankLabel.className = "coord-rank";
        rankLabel.textContent = String(rank);
        sqEl.appendChild(rankLabel);
      }
      if (row === 7) {
        const fileLabel = document.createElement("span");
        fileLabel.className = "coord-file";
        fileLabel.textContent = FILES[fileIdx];
        sqEl.appendChild(fileLabel);
      }

      if (
        currentState.last_move &&
        (currentState.last_move.from === sq || currentState.last_move.to === sq)
      ) {
        sqEl.classList.add("last-move");
      }

      if (selectedSquare === sq) {
        sqEl.classList.add("selected");
      }

      if (legalTargets.includes(sq)) {
        sqEl.classList.add(grid[sq] ? "legal-capture" : "legal-target");
      }

      const piece = grid[sq];
      if (piece) {
        const isWhitePiece = piece === piece.toUpperCase();
        if (
          (currentState.status === "check" || currentState.status === "checkmate") &&
          ((currentState.turn === "white" && piece === "K") ||
            (currentState.turn === "black" && piece === "k"))
        ) {
          sqEl.classList.add("in-check");
        }

        const pieceEl = document.createElement("span");
        pieceEl.className = `piece ${isWhitePiece ? "white" : "black"}`;
        pieceEl.textContent = PIECE_SYMBOLS[piece] || "";

        const canDrag = isMyTurn() && isMyPiece(piece);
        pieceEl.draggable = canDrag;
        pieceEl.addEventListener("dragstart", (e) => {
          if (!canDrag) {
            e.preventDefault();
            return;
          }
          selectedSquare = sq;
          e.dataTransfer.setData("text/plain", sq);
        });

        sqEl.appendChild(pieceEl);
      }

      sqEl.addEventListener("dragover", (e) => {
        e.preventDefault();
      });

      sqEl.addEventListener("drop", (e) => {
        e.preventDefault();
        const fromSq = e.dataTransfer.getData("text/plain");
        if (fromSq && fromSq !== sq && isMyTurn()) {
          const targets = getLegalTargetsFor(fromSq);
          if (targets.includes(sq)) {
            tryMove(fromSq, sq);
            selectedSquare = null;
          }
        }
      });

      sqEl.addEventListener("click", () => handleSquareClick(sq, grid));
      boardEl.appendChild(sqEl);
    }
  }
}

function updateStatusUI() {
  if (!currentState) return;

  playerColorEl.textContent = myColor === "white" ? "Blancas" : myColor === "black" ? "Negras" : "-";
  turnIndicatorEl.textContent = currentState.turn === "white" ? "Blancas" : "Negras";
  playersCountEl.textContent = `${currentState.players_count}/2`;

  const cp = currentState.connected_players || { white: null, black: null };
  presenceWhiteEl.classList.toggle("online", Boolean(cp.white));
  presenceWhiteTextEl.textContent = cp.white
    ? myColor === "white"
      ? `${cp.white} (Tú)`
      : cp.white
    : "Esperando...";

  presenceBlackEl.classList.toggle("online", Boolean(cp.black));
  presenceBlackTextEl.textContent = cp.black
    ? myColor === "black"
      ? `${cp.black} (Tú)`
      : cp.black
    : "Esperando...";

  gameStatusEl.className = "value status-badge";
  if (currentState.status === "checkmate") {
    const winnerText = currentState.winner === "white" ? "Blancas" : "Negras";
    gameStatusEl.textContent = `Jaque mate (${winnerText})`;
    gameStatusEl.classList.add("checkmate");
  } else if (currentState.status === "resigned") {
    const winnerText = currentState.winner === "white" ? "Blancas" : "Negras";
    gameStatusEl.textContent = `Rendición (Gana ${winnerText})`;
    gameStatusEl.classList.add("checkmate");
  } else if (currentState.status === "check") {
    gameStatusEl.textContent = "¡Jaque!";
    gameStatusEl.classList.add("check");
  } else if (currentState.status === "stalemate") {
    gameStatusEl.textContent = "Ahogado (Tablas)";
  } else if (currentState.status === "draw") {
    gameStatusEl.textContent = "Tablas";
  } else {
    gameStatusEl.textContent = "En juego";
    gameStatusEl.classList.add("playing");
  }

  renderMoveHistory();
  renderCapturedPieces();
}

function renderMoveHistory() {
  moveHistoryEl.innerHTML = "";
  const moves = currentState?.move_history || [];
  for (let i = 0; i < moves.length; i += 2) {
    const numEl = document.createElement("span");
    numEl.className = "move-num";
    numEl.textContent = `${i / 2 + 1}.`;
    const wEl = document.createElement("span");
    wEl.textContent = moves[i] || "";
    const bEl = document.createElement("span");
    bEl.textContent = moves[i + 1] || "";
    moveHistoryEl.appendChild(numEl);
    moveHistoryEl.appendChild(wEl);
    moveHistoryEl.appendChild(bEl);
  }
  moveHistoryEl.scrollTop = moveHistoryEl.scrollHeight;
}

function renderCapturedPieces() {
  if (!currentState) return;
  const startCounts = { P: 8, N: 2, B: 2, R: 2, Q: 1, p: 8, n: 2, b: 2, r: 2, q: 1 };
  const placement = currentState.fen.split(" ")[0];
  for (const ch of placement) {
    if (startCounts[ch] !== undefined) {
      startCounts[ch] -= 1;
    }
  }
  const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, P: 1, N: 3, B: 3, R: 5, Q: 9 };
  let whiteScore = 0;
  let blackScore = 0;
  const whiteCaptured = [];
  const blackCaptured = [];
  for (const p of ["q", "r", "b", "n", "p"]) {
    for (let i = 0; i < Math.max(0, startCounts[p]); i++) {
      whiteCaptured.push(PIECE_SYMBOLS[p]);
      whiteScore += PIECE_VALUES[p];
    }
  }
  for (const P of ["Q", "R", "B", "N", "P"]) {
    for (let i = 0; i < Math.max(0, startCounts[P]); i++) {
      blackCaptured.push(PIECE_SYMBOLS[P]);
      blackScore += PIECE_VALUES[P];
    }
  }
  const diff = whiteScore - blackScore;
  capturedWhiteEl.textContent = whiteCaptured.join("") + (diff > 0 ? ` (+${diff})` : "");
  capturedBlackEl.textContent = blackCaptured.join("") + (diff < 0 ? ` (+${-diff})` : "");
}

function appendChatMessage(sender, text, senderName) {
  const msgEl = document.createElement("div");
  if (sender === "system") {
    msgEl.className = "chat-msg system";
    msgEl.textContent = text;
  } else {
    msgEl.className = "chat-msg";
    const senderEl = document.createElement("span");
    senderEl.className = `sender ${sender}`;
    const colorLabel = sender === "white" ? "Blancas" : "Negras";
    senderEl.textContent = senderName ? `${senderName} (${colorLabel}):` : `${colorLabel}:`;
    const textEl = document.createElement("span");
    textEl.textContent = text;
    msgEl.appendChild(senderEl);
    msgEl.appendChild(textEl);
  }
  chatMessagesEl.appendChild(msgEl);
  chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
}

function connectToRoom(roomId) {
  if (ws) {
    ws.close();
    ws = null;
  }

  const cleanRoom = roomId.trim() || "sala1";
  roomInput.value = cleanRoom;
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${protocol}//${window.location.host}/ws/${encodeURIComponent(cleanRoom)}?username=${encodeURIComponent(myUsername || "Jugador")}`;

  setMessage("Conectando...");
  ws = new WebSocket(wsUrl);

  ws.onopen = () => {
    setMessage("");
    resetBtn.disabled = false;
    resignBtnEl.disabled = false;
    chatInputEl.disabled = false;
    chatSendBtnEl.disabled = false;
    camBtnEl.disabled = false;
    chatMessagesEl.innerHTML = "";
  };

  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.type === "init") {
      myColor = data.color;
      currentState = data;
      selectedSquare = null;
      updateStatusUI();
      renderBoard();
    } else if (data.type === "state") {
      const prevFen = currentState?.fen;
      currentState = data;
      selectedSquare = null;
      updateStatusUI();
      renderBoard();
      if (prevFen && prevFen !== data.fen) {
        if (data.status === "checkmate") playTone(220, 0.25, "triangle");
        else if (data.status === "check") playTone(520, 0.14, "sine");
        else playTone(340, 0.06, "sine");
      }
    } else if (data.type === "chat") {
      appendChatMessage(data.sender, data.text, data.sender_name);
    } else if (data.type === "webrtc-offer") {
      const pc = createPeerConnection();
      pc.setRemoteDescription(new RTCSessionDescription(data.sdp))
        .then(() => pc.createAnswer())
        .then((answer) => pc.setLocalDescription(answer).then(() => answer))
        .then((answer) => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "webrtc-answer", sdp: answer }));
          }
        })
        .catch(() => {});
    } else if (data.type === "webrtc-answer") {
      if (peerConnection) {
        peerConnection.setRemoteDescription(new RTCSessionDescription(data.sdp)).catch(() => {});
      }
    } else if (data.type === "webrtc-ice") {
      if (peerConnection && data.candidate) {
        peerConnection.addIceCandidate(new RTCIceCandidate(data.candidate)).catch(() => {});
      }
    } else if (data.type === "webrtc-hangup") {
      remoteVideoEl.srcObject = null;
    } else if (data.type === "error") {
      setMessage(data.message || "Error");
    }
  };

  ws.onclose = () => {
    resetBtn.disabled = true;
    resignBtnEl.disabled = true;
    chatInputEl.disabled = true;
    chatSendBtnEl.disabled = true;
    camBtnEl.disabled = true;
    gameStatusEl.textContent = "Desconectado";
    gameStatusEl.className = "value status-badge";
  };

  ws.onerror = () => {
    setMessage("Error de conexión WebSocket.");
  };
}

joinBtn.addEventListener("click", () => {
  connectToRoom(roomInput.value);
});

resetBtn.addEventListener("click", () => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "reset" }));
    setMessage("");
  }
});

resignBtnEl.addEventListener("click", () => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "resign" }));
  }
});

soundBtnEl.addEventListener("click", () => {
  soundEnabled = !soundEnabled;
  soundBtnEl.textContent = soundEnabled ? "🔊 Sonido" : "🔇 Silencio";
});

camBtnEl.addEventListener("click", () => {
  startCamera();
});

boardThemeEl.addEventListener("change", (e) => {
  applyBoardTheme(e.target.value);
});

const savedTheme = localStorage.getItem("chess_board_theme") || "classic";
boardThemeEl.value = savedTheme;
applyBoardTheme(savedTheme);

promotionModalEl.addEventListener("click", (e) => {
  const btn = e.target.closest(".promo-btn");
  if (!btn || !pendingPromotion) return;
  const piece = btn.dataset.piece;
  sendMove(pendingPromotion.from, pendingPromotion.to, piece);
  pendingPromotion = null;
  promotionModalEl.classList.add("hidden");
});

emojiBarEl.addEventListener("click", (e) => {
  const btn = e.target.closest(".emoji-btn");
  if (!btn || chatInputEl.disabled) return;
  chatInputEl.value += btn.dataset.emoji || "";
  chatInputEl.focus();
});

chatFormEl.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = chatInputEl.value.trim();
  if (!text || !ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify({ type: "chat", text }));
  chatInputEl.value = "";
});

async function handleAuth(endpoint) {
  authErrorEl.textContent = "";
  const username = authUsernameEl.value.trim();
  const password = authPasswordEl.value;
  if (username.length < 2 || password.length < 3) {
    authErrorEl.textContent = "Usuario (mín. 2) y contraseña (mín. 3) requeridos.";
    return;
  }
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (!res.ok) {
      authErrorEl.textContent = data.detail || "Error de autenticación.";
      return;
    }
    myUsername = data.username;
    currentUserEl.textContent = myUsername;
    loginScreenEl.classList.add("hidden");
    gameScreenEl.classList.remove("hidden");

    const params = new URLSearchParams(window.location.search);
    const initialRoom = params.get("room") || "sala1";
    connectToRoom(initialRoom);
  } catch {
    authErrorEl.textContent = "No se pudo conectar con el servidor.";
  }
}

authFormEl.addEventListener("submit", (e) => {
  e.preventDefault();
  handleAuth("/api/login");
});

registerBtnEl.addEventListener("click", () => {
  handleAuth("/api/register");
});

logoutBtnEl.addEventListener("click", () => {
  if (ws) {
    ws.close();
    ws = null;
  }
  myUsername = null;
  myColor = null;
  currentState = null;
  gameScreenEl.classList.add("hidden");
  loginScreenEl.classList.remove("hidden");
  authPasswordEl.value = "";
});