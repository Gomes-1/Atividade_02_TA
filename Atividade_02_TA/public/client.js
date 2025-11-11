const socket = io();

// UI
const nameInput = document.getElementById('name');
const colorInput = document.getElementById('color');
const joinBtn = document.getElementById('joinBtn');
const messages = document.getElementById('messages');
const scoreboardEl = document.getElementById('scoreboard');

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const WORLD = { width: canvas.width, height: canvas.height };
const PLAYER_RADIUS = 20;
const ITEM_RADIUS = 10;

let me = null;
let players = {}; // id -> {id,name,color,x,y,score}
let items = {};   // id -> {id,x,y}
let keys = {};
let lastSent = { x: 0, y: 0 };
let sendInterval = 50; // ms
let lastSendTime = 0;

function log(msg) {
  const el = document.createElement('div');
  el.textContent = msg;
  messages.appendChild(el);
  messages.scrollTop = messages.scrollHeight;
}

function render() {
  ctx.clearRect(0,0,canvas.width,canvas.height);

  // items
  for (const id in items) {
    const it = items[id];
    ctx.beginPath();
    ctx.arc(it.x, it.y, ITEM_RADIUS, 0, Math.PI*2);
    ctx.fillStyle = '#ffb400';
    ctx.fill();
    ctx.stroke();
  }

  // players
  for (const id in players) {
    const p = players[id];
    ctx.beginPath();
    ctx.arc(p.x, p.y, PLAYER_RADIUS, 0, Math.PI*2);
    ctx.fillStyle = p.color || '#007bff';
    ctx.fill();
    ctx.strokeStyle = '#222';
    ctx.stroke();

    // name
    ctx.fillStyle = '#000';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(p.name || 'player', p.x, p.y - PLAYER_RADIUS - 6);
  }
}

function applyLocalMovement(dt) {
  if (!me) return;

  const speed = 150; // px/s
  let dx = 0, dy = 0;
  if (keys['ArrowUp'] || keys['w']) dy -= 1;
  if (keys['ArrowDown'] || keys['s']) dy += 1;
  if (keys['ArrowLeft'] || keys['a']) dx -= 1;
  if (keys['ArrowRight'] || keys['d']) dx += 1;

  if (dx === 0 && dy === 0) return;

  const len = Math.hypot(dx, dy) || 1;
  dx = dx / len;
  dy = dy / len;

  const moveX = me.x + dx * speed * dt;
  const moveY = me.y + dy * speed * dt;

  // clamp to world (barreiras)
  me.x = Math.max(PLAYER_RADIUS, Math.min(WORLD.width - PLAYER_RADIUS, moveX));
  me.y = Math.max(PLAYER_RADIUS, Math.min(WORLD.height - PLAYER_RADIUS, moveY));
}

function sendDeltaIfNeeded(now) {
  if (!me) return;
  if (now - lastSendTime < sendInterval) return;
  // only send if moved enough
  if (Math.hypot(me.x - lastSent.x, me.y - lastSent.y) > 1) {
    socket.emit('delta', { x: me.x, y: me.y });
    lastSent.x = me.x;
    lastSent.y = me.y;
    lastSendTime = now;
  }
}

let lastTime = performance.now();
function loop(now) {
  const dt = (now - lastTime) / 1000;
  lastTime = now;
  applyLocalMovement(dt);
  render();
  sendDeltaIfNeeded(now);
  requestAnimationFrame(loop);
}

// socket handlers
joinBtn.addEventListener('click', () => {
  const name = nameInput.value.trim() || undefined;
  const color = colorInput.value || undefined;
  socket.emit('join', { name, color }, (resp) => {
    // resp: {id, world, players, items}
    me = { id: resp.id, x: 50, y: 50, name: name || 'Me', color: color || '#007bff', score: 0 };
    if (resp.players) {
      players = JSON.parse(JSON.stringify(resp.players)); // clone
    }
    if (resp.items) items = JSON.parse(JSON.stringify(resp.items));
    players[me.id] = me;
    lastSent.x = me.x; lastSent.y = me.y;
    log('Conectado! ID: ' + me.id);
    updateScoreboardUI();
  });
});

window.addEventListener('keydown', (e) => { keys[e.key] = true; });
window.addEventListener('keyup', (e) => { keys[e.key] = false; });

socket.on('playerJoined', (p) => {
  players[p.id] = p;
  log(`${p.name} entrou no jogo.`);
  updateScoreboardUI();
});

socket.on('playerMoved', (data) => {
  if (!players[data.id]) return;
  players[data.id].x = data.x;
  players[data.id].y = data.y;
});

socket.on('playerUpdated', (p) => {
  players[p.id] = p;
  updateScoreboardUI();
});

socket.on('moveRejected', (pos) => {
  // server tells us to revert to authoritative pos
  if (me) {
    me.x = pos.x;
    me.y = pos.y;
  }
});

socket.on('playerDisconnected', (info) => {
  delete players[info.id];
  log(info.message || `${info.name} saiu.`);
  updateScoreboardUI();
});

socket.on('itemSpawn', (it) => {
  items[it.id] = it;
});

socket.on('itemCollected', (data) => {
  // remove item
  delete items[data.itemId];
  // update player's score
  if (players[data.by]) players[data.by].score = data.newScore;
  log(`${data.name || data.by} coletou um item!`);
  updateScoreboardUI();
});

socket.on('scoreboard', (board) => {
  // board: [{id,name,score}]
  // update local players
  board.forEach(entry => {
    if (!players[entry.id]) {
      players[entry.id] = { id: entry.id, name: entry.name, x: 50, y: 50, color: '#888', score: entry.score };
    } else {
      players[entry.id].score = entry.score;
      players[entry.id].name = entry.name;
    }
  });
  updateScoreboardUI();
});

// when someone changes profile
socket.on('playerUpdated', (p) => {
  players[p.id] = p;
});

function updateScoreboardUI() {
  const arr = Object.values(players).map(p => ({ id: p.id, name: p.name, score: p.score || 0 }));
  arr.sort((a,b) => b.score - a.score);
  scoreboardEl.innerHTML = '<strong>Placar</strong><br>';
  arr.forEach((p, i) => {
    scoreboardEl.innerHTML += `${i+1}. ${p.name} — ${p.score}<br>`;
  });
}

// start render loop
requestAnimationFrame(loop);
