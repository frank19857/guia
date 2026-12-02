from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

import chess
from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
USERS_FILE = BASE_DIR / "users.json"

app = FastAPI(title="Ajedrez Online WebSocket")
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


class AuthRequest(BaseModel):
    username: str
    password: str


def _hash_password(password: str) -> str:
    return hashlib.sha256(password.encode("utf-8")).hexdigest()


def _load_users() -> dict[str, str]:
    if not USERS_FILE.exists():
        return {}
    try:
        return json.loads(USERS_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _save_users(users: dict[str, str]) -> None:
    USERS_FILE.write_text(json.dumps(users, indent=2), encoding="utf-8")


@dataclass
class Room:
    board: chess.Board = field(default_factory=chess.Board)
    players: dict[str, WebSocket] = field(default_factory=dict)
    player_names: dict[str, str] = field(default_factory=dict)
    move_history: list[str] = field(default_factory=list)
    resigned_by: Optional[str] = None
    last_move: Optional[dict[str, str]] = None

    def get_status(self) -> str:
        if self.resigned_by:
            return "resigned"
        if self.board.is_checkmate():
            return "checkmate"
        if self.board.is_stalemate():
            return "stalemate"
        if self.board.is_insufficient_material() or self.board.can_claim_threefold_repetition() or self.board.can_claim_fifty_moves():
            return "draw"
        if self.board.is_check():
            return "check"
        return "playing"

    def get_state_payload(self) -> dict:
        turn = "white" if self.board.turn == chess.WHITE else "black"
        winner = None
        if self.resigned_by:
            winner = "black" if self.resigned_by == "white" else "white"
        elif self.board.is_checkmate():
            winner = "black" if self.board.turn == chess.WHITE else "white"

        return {
            "type": "state",
            "fen": self.board.fen(),
            "turn": turn,
            "starts_first": "white",
            "status": self.get_status(),
            "winner": winner,
            "legal_moves": [move.uci() for move in self.board.legal_moves],
            "players_count": len(self.players),
            "connected_players": {
                "white": self.player_names.get("white"),
                "black": self.player_names.get("black"),
            },
            "move_history": self.move_history,
            "last_move": self.last_move,
        }


rooms: dict[str, Room] = {}


async def broadcast_json(room: Room, payload: dict) -> None:
    disconnected: list[str] = []
    for color, ws in room.players.items():
        try:
            await ws.send_json(payload)
        except Exception:
            disconnected.append(color)
    for color in disconnected:
        room.players.pop(color, None)


async def broadcast_state(room: Room) -> None:
    await broadcast_json(room, room.get_state_payload())


async def relay_to_other(room: Room, sender_color: str, payload: dict) -> None:
    for color, ws in list(room.players.items()):
        if color != sender_color:
            try:
                await ws.send_json(payload)
            except Exception:
                room.players.pop(color, None)


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.post("/api/register")
async def register(req: AuthRequest) -> dict:
    username = req.username.strip()
    if len(username) < 2 or len(req.password) < 3:
        raise HTTPException(status_code=400, detail="Usuario (mín. 2) y contraseña (mín. 3) requeridos.")
    users = _load_users()
    if username in users:
        raise HTTPException(status_code=409, detail="Ese nombre de usuario ya existe.")
    users[username] = _hash_password(req.password)
    _save_users(users)
    return {"ok": True, "username": username}


@app.post("/api/login")
async def login(req: AuthRequest) -> dict:
    username = req.username.strip()
    users = _load_users()
    if username not in users or users[username] != _hash_password(req.password):
        raise HTTPException(status_code=401, detail="Usuario o contraseña incorrectos.")
    return {"ok": True, "username": username}


@app.websocket("/ws/{room_id}")
async def websocket_endpoint(
    websocket: WebSocket,
    room_id: str,
    username: str = Query(default="Jugador"),
) -> None:
    await websocket.accept()
    room_id = room_id.strip() or "sala1"
    username = username.strip()[:24] or "Jugador"

    room = rooms.get(room_id)
    if room is None:
        room = Room()
        rooms[room_id] = room

    if "white" not in room.players:
        color = "white"
    elif "black" not in room.players:
        color = "black"
    else:
        await websocket.send_json({"type": "error", "message": "La sala está llena (máximo 2 jugadores)."})
        await websocket.close(code=1008)
        return

    room.players[color] = websocket
    room.player_names[color] = username

    init_payload = room.get_state_payload()
    init_payload["type"] = "init"
    init_payload["color"] = color
    init_payload["room_id"] = room_id
    await websocket.send_json(init_payload)

    # Notify all players in the room about updated player count
    await broadcast_state(room)
    label = "Blancas" if color == "white" else "Negras"
    await broadcast_json(room, {"type": "chat", "sender": "system", "text": f"{username} ({label}) se conectó."})

    try:
        while True:
            data = await websocket.receive_json()
            msg_type = data.get("type")

            if msg_type == "move":
                expected_turn = "white" if room.board.turn == chess.WHITE else "black"
                if color != expected_turn:
                    await websocket.send_json({"type": "error", "message": "No es tu turno."})
                    continue

                if room.board.is_game_over() or room.resigned_by:
                    await websocket.send_json({"type": "error", "message": "La partida ya terminó."})
                    continue

                from_sq = str(data.get("from", "")).lower()
                to_sq = str(data.get("to", "")).lower()
                promotion = str(data.get("promotion", "")).lower()

                uci = f"{from_sq}{to_sq}{promotion}"
                try:
                    move = chess.Move.from_uci(uci)
                except ValueError:
                    await websocket.send_json({"type": "error", "message": "Movimiento inválido."})
                    continue

                # If pawn reaches last rank without promotion specified, default to queen
                if move not in room.board.legal_moves and not promotion:
                    queen_uci = f"{from_sq}{to_sq}q"
                    try:
                        queen_move = chess.Move.from_uci(queen_uci)
                        if queen_move in room.board.legal_moves:
                            move = queen_move
                    except ValueError:
                        pass

                if move in room.board.legal_moves:
                    san = room.board.san(move)
                    room.board.push(move)
                    room.move_history.append(san)
                    room.last_move = {"from": from_sq, "to": to_sq}
                    await broadcast_state(room)
                else:
                    await websocket.send_json({"type": "error", "message": "Movimiento ilegal."})

            elif msg_type == "reset":
                room.board.reset()
                room.move_history.clear()
                room.resigned_by = None
                room.last_move = None
                await broadcast_state(room)
                await broadcast_json(room, {"type": "chat", "sender": "system", "text": "Partida reiniciada. Empiezan las Blancas."})

            elif msg_type == "resign":
                if not room.board.is_game_over() and not room.resigned_by:
                    room.resigned_by = color
                    await broadcast_state(room)
                    label = "Blancas" if color == "white" else "Negras"
                    await broadcast_json(room, {"type": "chat", "sender": "system", "text": f"{username} ({label}) se rindió."})

            elif msg_type == "chat":
                text = str(data.get("text", "")).strip()
                if text:
                    await broadcast_json(
                        room,
                        {
                            "type": "chat",
                            "sender": color,
                            "sender_name": username,
                            "text": text[:300],
                        },
                    )

            elif msg_type in ("webrtc-offer", "webrtc-answer", "webrtc-ice", "webrtc-hangup"):
                await relay_to_other(room, color, data)

    except WebSocketDisconnect:
        room.players.pop(color, None)
        room.player_names.pop(color, None)
        if not room.players:
            rooms.pop(room_id, None)
        else:
            await broadcast_state(room)
            label = "Blancas" if color == "white" else "Negras"
            await broadcast_json(room, {"type": "chat", "sender": "system", "text": f"{username} ({label}) se desconectó."})