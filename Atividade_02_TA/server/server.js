const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const WORLD = { width: 800, height: 600 };
const PLAYER_RADIUS = 20;
const ITEM_RADIUS = 10;
const ITEM_SPAWN_INTERVAL_MS = 5000;

app.use(express.static('../public'));

let players = {}; // socketId -> {id, name, color, x,y,score}
let items = {};   // itemId -> {id,x,y}
let nextItemId = 1;

function rnd(min, max) {
  return Math.floor(Math.random() * (max - min)) + min;
}

function spawnItem() {
  const id = 'item_' + nextItemId++;
  const x = rnd(ITEM_RADIUS, WORLD.width - ITEM_RADIUS);
  const y = rnd(ITEM_RADIUS, WORLD.height - ITEM_RADIUS);
  items[id] = { id, x, y };
  io.emit('itemSpawn', items[id]);
}

// collision helpers
function circlesOverlap(a, b, ra, rb) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dist2 = dx*dx + dy*dy;
  const r = ra + rb;
  return dist2 < r*r;
}

function playerWouldCollideWithOthers(candidate) {
  for (const id in players) {
    if (id === candidate.id) continue;
    const p = players[id];
    if (circlesOverlap(candidate, p, PLAYER_RADIUS, PLAYER_RADIUS)) {
      return true;
    }
  }
  return false;
}

function checkCollectItems(player) {
  for (const itemId in items) {
    const item = items[itemId];
    if (circlesOverlap(player, item, PLAYER_RADIUS, ITEM_RADIUS)) {
      // collect
      delete items[itemId];
      player.score = (player.score || 0) + 1;
      io.emit('itemCollected', { itemId, by: player.id, newScore: player.score, playerId: player.id, name: player.name });
      broadcastScores();
    }
  }
}

function broadcastScores() {
  const leaderboard = Object.values(players)
    .map(p => ({ id: p.id, name: p.name, score: p.score || 0 }))
    .sort((a,b) => b.score - a.score);
  io.emit('scoreboard', leaderboard);
}

// spawn initial items periodically
setInterval(() => {
  spawnItem();
}, ITEM_SPAWN_INTERVAL_MS);

// socket handling
io.on('connection', (socket) => {
  console.log('conn', socket.id);

  socket.on('join', (data, ack) => {
    // data: {name, color, x?, y?}
    const startX = data.x || rnd(PLAYER_RADIUS, WORLD.width - PLAYER_RADIUS);
    const startY = data.y || rnd(PLAYER_RADIUS, WORLD.height - PLAYER_RADIUS);

    players[socket.id] = {
      id: socket.id,
      name: data.name || ('Jogador_' + socket.id.slice(0,4)),
      color: data.color || '#'+(Math.random()*0xFFFFFF<<0).toString(16).padStart(6,'0'),
      x: startX,
      y: startY,
      score: 0
    };

    // ack client with world and current state
    ack && ack({ id: socket.id, world: WORLD, players: players, items: items });

    // notify others
    socket.broadcast.emit('playerJoined', players[socket.id]);
    broadcastScores();
  });

  // delta updates from client: {dx,dy,x,y}
  socket.on('delta', (delta) => {
    const player = players[socket.id];
    if (!player) return;

    // apply delta if present, otherwise set absolute
    let newX = (typeof delta.x === 'number') ? delta.x : player.x + (delta.dx || 0);
    let newY = (typeof delta.y === 'number') ? delta.y : player.y + (delta.dy || 0);

    // clamp to world (barreiras)
    newX = Math.max(PLAYER_RADIUS, Math.min(WORLD.width - PLAYER_RADIUS, newX));
    newY = Math.max(PLAYER_RADIUS, Math.min(WORLD.height - PLAYER_RADIUS, newY));

    const candidate = { id: socket.id, x: newX, y: newY };

    // check collisions with other players
    if (playerWouldCollideWithOthers(candidate)) {
      // ignore move (server authoritative)
      socket.emit('moveRejected', { x: player.x, y: player.y });
      return;
    }

    // accept move
    player.x = newX;
    player.y = newY;

    // check item collections
    checkCollectItems(player);

    // broadcast minimal update to others
    socket.broadcast.emit('playerMoved', { id: player.id, x: player.x, y: player.y });
  });

  // explicit request to change name/color
  socket.on('updateProfile', (data) => {
    const player = players[socket.id];
    if (!player) return;
    if (data.name) player.name = data.name;
    if (data.color) player.color = data.color;
    io.emit('playerUpdated', player);
    broadcastScores();
  });

  socket.on('disconnect', () => {
    const p = players[socket.id];
    if (p) {
      delete players[socket.id];
      io.emit('playerDisconnected', { id: socket.id, name: p.name, message: `${p.name} saiu do jogo.` });
      broadcastScores();
    }
  });
});

// simple endpoint for health
app.get('/health', (req, res) => res.json({ ok: true }));

server.listen(PORT, () => {
  console.log(`Server rodando em http://localhost:${PORT}`);
});
