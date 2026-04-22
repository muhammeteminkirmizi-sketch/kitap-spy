const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const cors = require('cors');

const app = express();
app.use(cors());

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  },
  transports: ['polling', 'websocket'],
  pingTimeout: 120000,
  pingInterval: 30000,
  maxHttpBufferSize: 1e6
});

// Statik dosyaları serve et
app.use(express.static(path.join(__dirname, 'public')));

// Kelime havuzunu yükle
const wordsData = JSON.parse(fs.readFileSync(path.join(__dirname, 'words.json'), 'utf8'));

// Odalar
const rooms = new Map();

// ============================================
// YARDIMCI FONKSİYONLAR
// ============================================

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  if (rooms.has(code)) return generateRoomCode();
  return code;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function getRandomWord(category) {
  let pool = [];
  if (category && wordsData.categories[category]) {
    pool = wordsData.categories[category].words;
  } else {
    Object.values(wordsData.categories).forEach(cat => {
      pool = pool.concat(cat.words);
    });
  }
  return pool[Math.floor(Math.random() * pool.length)];
}

function getCategoryName(categoryId) {
  if (!categoryId || categoryId === 'karisik') return 'Karışık';
  const cat = wordsData.categories[categoryId];
  return cat ? cat.name : 'Karışık';
}

function getCategoryList() {
  const list = [{ id: 'karisik', name: 'Karışık', emoji: '🎲' }];
  Object.entries(wordsData.categories).forEach(([id, cat]) => {
    list.push({ id, name: cat.name, emoji: cat.emoji });
  });
  return list;
}

function assignRoles(room) {
  const playerCount = room.players.length;
  const spyCount = playerCount >= 8 ? 2 : 1;

  const word = getRandomWord(room.category);
  room.currentWord = word;
  room.spyCount = spyCount;

  const indices = room.players.map((_, i) => i);
  const shuffledIndices = shuffle(indices);
  const spyIndices = shuffledIndices.slice(0, spyCount);

  room.players.forEach((player, index) => {
    if (spyIndices.includes(index)) {
      player.role = 'spy';
      player.word = null;
    } else {
      player.role = 'villager';
      player.word = word;
    }
    player.hasSeenCard = false;
    player.isEliminated = false;
    player.votes = 0;
  });

  room.turnOrder = shuffle(room.players.map(p => p.id));
  room.currentTurnIndex = 0;

  return { word, spyCount, spyIndices };
}

// ============================================
// SOCKET.IO LOGIC
// ============================================

io.on('connection', (socket) => {
  console.log('🔌 Yeni bağlantı:', socket.id);

  socket.emit('categoryList', getCategoryList());

  // ---- ODA OLUŞTUR ----
  socket.on('createRoom', ({ playerName, category }) => {
    const roomCode = generateRoomCode();
    const room = {
      code: roomCode,
      category: category || 'karisik',
      players: [{
        id: socket.id,
        name: playerName,
        role: null,
        word: null,
        hasSeenCard: false,
        isEliminated: false,
        votes: 0,
        score: 0,
        isHost: true
      }],
      host: socket.id,
      status: 'waiting',
      currentWord: null,
      spyCount: 0,
      turnOrder: [],
      currentTurnIndex: 0,
      timer: null,
      timerDuration: 0,
      timerStartedAt: null,
      round: 0,
      votingState: {
        initiator: null,
        target: null,
        votes: {},
        active: false
      }
    };

    rooms.set(roomCode, room);
    socket.join(roomCode);
    socket.roomCode = roomCode;
    socket.playerName = playerName;

    socket.emit('roomCreated', {
      roomCode,
      player: room.players[0],
      players: room.players,
      categoryName: getCategoryName(room.category)
    });

    console.log(`🏠 Oda oluşturuldu: ${roomCode} | Kategori: ${category}`);
  });

  // ---- ODAYA KATIL ----
  socket.on('joinRoom', ({ roomCode, playerName }) => {
    const code = roomCode.toUpperCase().trim();
    const room = rooms.get(code);

    if (!room) {
      socket.emit('error', { message: 'Oda bulunamadı! Kodu kontrol et.' });
      return;
    }
    if (room.players.length >= 10) {
      socket.emit('error', { message: 'Oda dolu! (Maksimum 10 kişi)' });
      return;
    }
    if (room.status !== 'waiting') {
      socket.emit('error', { message: 'Oyun çoktan başladı!' });
      return;
    }
    if (room.players.some(p => p.name.toLowerCase() === playerName.toLowerCase())) {
      socket.emit('error', { message: 'Bu isim zaten kullanılıyor!' });
      return;
    }

    const newPlayer = {
      id: socket.id,
      name: playerName,
      role: null,
      word: null,
      hasSeenCard: false,
      isEliminated: false,
      votes: 0,
      score: 0,
      isHost: false
    };

    room.players.push(newPlayer);
    socket.join(code);
    socket.roomCode = code;
    socket.playerName = playerName;

    socket.emit('joinedRoom', {
      roomCode: room.code,
      player: newPlayer,
      players: room.players,
      categoryName: getCategoryName(room.category)
    });

    io.to(room.code).emit('playerJoined', {
      players: room.players,
      newPlayer: newPlayer.name
    });

    console.log(`👤 ${playerName} odaya katıldı: ${code} (${room.players.length}/10)`);
  });

  // ---- OYUNU BAŞLAT ----
  socket.on('startGame', ({ roomCode, timerMinutes }) => {
    const room = rooms.get(roomCode);
    if (!room) return;
    if (room.host !== socket.id) {
      socket.emit('error', { message: 'Sadece oda kurucusu oyunu başlatabilir!' });
      return;
    }
    if (room.players.length < 3) {
      socket.emit('error', { message: 'En az 3 kişi gerekli!' });
      return;
    }

    const result = assignRoles(room);
    room.status = 'playing';
    room.round++;
    room.timerDuration = (timerMinutes || 5) * 60;
    room.timerStartedAt = null;

    room.players.forEach(player => {
      io.to(player.id).emit('gameStarted', {
        role: player.role,
        word: player.word,
        category: room.category,
        categoryName: getCategoryName(room.category),
        spyCount: room.spyCount,
        playerCount: room.players.length,
        players: room.players.map(p => ({
          id: p.id,
          name: p.name,
          isHost: p.isHost,
          hasSeenCard: p.hasSeenCard,
          isEliminated: p.isEliminated
        })),
        timerDuration: room.timerDuration,
        round: room.round
      });
    });

    console.log(`🎮 Oyun başladı: ${roomCode} | Kelime: ${result.word}`);
  });

  // ---- KARTI GÖR ----
  socket.on('cardSeen', ({ roomCode }) => {
    const room = rooms.get(roomCode);
    if (!room) return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;

    player.hasSeenCard = true;

    io.to(roomCode).emit('playerSeenCard', {
      playerId: socket.id,
      playerName: player.name,
      allSeen: room.players.filter(p => !p.isEliminated).every(p => p.hasSeenCard)
    });

    if (room.players.filter(p => !p.isEliminated).every(p => p.hasSeenCard)) {
      room.timerStartedAt = Date.now();
      io.to(roomCode).emit('timerStart', {
        duration: room.timerDuration,
        turnOrder: room.turnOrder,
        currentTurnIndex: room.currentTurnIndex,
        currentTurnPlayer: room.turnOrder[room.currentTurnIndex]
      });
    }
  });

  // ---- SIRA GEÇİR ----
  socket.on('nextTurn', ({ roomCode }) => {
    const room = rooms.get(roomCode);
    if (!room || room.status !== 'playing') return;
    const currentTurnPlayer = room.turnOrder[room.currentTurnIndex];
    if (socket.id !== currentTurnPlayer && socket.id !== room.host) return;

    let nextIndex = room.currentTurnIndex;
    do {
      nextIndex = (nextIndex + 1) % room.turnOrder.length;
    } while (
      room.players.find(p => p.id === room.turnOrder[nextIndex])?.isEliminated &&
      nextIndex !== room.currentTurnIndex
    );

    room.currentTurnIndex = nextIndex;

    io.to(roomCode).emit('turnChanged', {
      currentTurnIndex: room.currentTurnIndex,
      currentTurnPlayer: room.turnOrder[room.currentTurnIndex]
    });
  });

  // ---- OYLAMA BAŞLAT ----
  socket.on('startVote', ({ roomCode, targetId }) => {
    const room = rooms.get(roomCode);
    if (!room || room.status !== 'playing') return;
    if (room.votingState.active) {
      socket.emit('error', { message: 'Zaten bir oylama devam ediyor!' });
      return;
    }

    const initiator = room.players.find(p => p.id === socket.id);
    const target = room.players.find(p => p.id === targetId);
    if (!initiator || !target) return;
    if (target.isEliminated) {
      socket.emit('error', { message: 'Bu oyuncu zaten elendi!' });
      return;
    }

    room.status = 'voting';
    room.votingState = {
      initiator: socket.id,
      target: targetId,
      votes: {},
      active: true
    };
    room.votingState.votes[socket.id] = 'agree';

    io.to(roomCode).emit('voteStarted', {
      initiatorName: initiator.name,
      targetName: target.name,
      targetId: targetId,
      votes: room.votingState.votes,
      totalVoters: room.players.filter(p => !p.isEliminated).length
    });

    console.log(`🗳️ Oylama: ${initiator.name} → ${target.name}`);
  });

  // ---- OY VER ----
  socket.on('castVote', ({ roomCode, vote }) => {
    const room = rooms.get(roomCode);
    if (!room || room.status !== 'voting') return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player || player.isEliminated) return;

    room.votingState.votes[socket.id] = vote;
    const activePlayers = room.players.filter(p => !p.isEliminated);
    const totalVotes = Object.keys(room.votingState.votes).length;

    io.to(roomCode).emit('voteUpdate', {
      votes: room.votingState.votes,
      totalVotes,
      totalVoters: activePlayers.length
    });

    if (totalVotes >= activePlayers.length) {
      resolveVote(room);
    }
  });

  // ---- CASUSUN SON TAHMİNİ ----
  socket.on('spyGuess', ({ roomCode, guess }) => {
    const room = rooms.get(roomCode);
    if (!room || room.status !== 'spyGuess') return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player || player.role !== 'spy') return;

    const isCorrect = guess.toLowerCase().trim() === room.currentWord.toLowerCase().trim();
    room.status = 'finished';
    
    if (isCorrect) room.players.filter(p => p.role === 'spy').forEach(p => p.score++);
    else room.players.filter(p => p.role !== 'spy').forEach(p => p.score++);

    io.to(roomCode).emit('gameOver', {
      reason: isCorrect ? 'spy_guessed_word' : 'spy_failed_guess',
      word: room.currentWord,
      spies: room.players.filter(p => p.role === 'spy').map(p => ({ id: p.id, name: p.name })),
      winner: isCorrect ? 'spy' : 'villagers',
      guess: guess,
      players: room.players
    });
  });

  // ---- CASUSUN TAHMİN ATLAMASI ----
  socket.on('spySkipGuess', ({ roomCode }) => {
    const room = rooms.get(roomCode);
    if (!room || room.status !== 'spyGuess') return;
    room.status = 'finished';
    room.players.filter(p => p.role !== 'spy').forEach(p => p.score++);

    io.to(roomCode).emit('gameOver', {
      reason: 'spy_skipped_guess',
      word: room.currentWord,
      spies: room.players.filter(p => p.role === 'spy').map(p => ({ id: p.id, name: p.name })),
      winner: 'villagers',
      guess: null,
      players: room.players
    });
  });

  // ---- SÜRE BİTTİ ----
  socket.on('timeUp', ({ roomCode }) => {
    const room = rooms.get(roomCode);
    if (!room || room.status !== 'playing') return;
    if (socket.id !== room.host) return;

    room.status = 'finished';
    room.players.filter(p => p.role === 'spy').forEach(p => p.score++);

    io.to(roomCode).emit('gameOver', {
      reason: 'time_up',
      word: room.currentWord,
      spies: room.players.filter(p => p.role === 'spy').map(p => ({ id: p.id, name: p.name })),
      winner: 'spy',
      players: room.players
    });
  });

  // ---- YENİ ROUND VEYA YENİ OYUN ----
  socket.on('newRound', ({ roomCode, category, timerMinutes, resetScores }) => {
    const room = rooms.get(roomCode);
    if (!room) return;
    if (room.host !== socket.id) return;
    if (room.players.length < 3) {
      socket.emit('error', { message: 'Devam için en az 3 kişi gerekli!' });
      return;
    }

    if (resetScores) {
      room.players.forEach(p => p.score = 0);
      room.round = 0;
    }

    if (category) room.category = category;
    room.votingState = { initiator: null, target: null, votes: {}, active: false };

    const result = assignRoles(room);
    room.status = 'playing';
    room.round++;
    room.timerDuration = (timerMinutes || 5) * 60;
    room.timerStartedAt = null;

    room.players.forEach(player => {
      io.to(player.id).emit('gameStarted', {
        role: player.role,
        word: player.word,
        category: room.category,
        categoryName: getCategoryName(room.category),
        spyCount: room.spyCount,
        playerCount: room.players.length,
        players: room.players.map(p => ({
          id: p.id,
          name: p.name,
          isHost: p.isHost,
          hasSeenCard: p.hasSeenCard,
          isEliminated: p.isEliminated
        })),
        timerDuration: room.timerDuration,
        round: room.round
      });
    });

    console.log(`🔄 Yeni round: ${roomCode} | Kelime: ${result.word}`);
  });

  // ---- LOBİYE DÖN ----
  socket.on('returnToLobby', ({ roomCode }) => {
    const room = rooms.get(roomCode);
    if (!room) return;
    if (room.host !== socket.id) return;

    room.status = 'waiting';
    room.currentWord = null;
    room.spyCount = 0;
    room.turnOrder = [];
    room.currentTurnIndex = 0;
    room.timerStartedAt = null;
    room.votingState = { initiator: null, target: null, votes: {}, active: false };
    room.players.forEach(p => {
      p.role = null;
      p.word = null;
      p.hasSeenCard = false;
      p.isEliminated = false;
      p.votes = 0;
    });

    io.to(roomCode).emit('returnedToLobby', { players: room.players });
  });

  // ---- ODADAN AYRIL ----
  socket.on('leaveRoom', () => {
    if (socket.roomCode) {
      const room = rooms.get(socket.roomCode);
      if (room) {
        room.players = room.players.filter(p => p.id !== socket.id);
        socket.leave(socket.roomCode);
        
        if (room.players.length === 0) {
          rooms.delete(socket.roomCode);
          console.log('🗑️ Oda silindi (boş):', socket.roomCode);
        } else {
          // If host left, assign new host
          if (room.host === socket.id) {
            const newHost = room.players[0];
            room.host = newHost.id;
            newHost.isHost = true;
            io.to(room.code).emit('newHost', {
              hostId: newHost.id,
              hostName: newHost.name,
              players: room.players
            });
          }
          io.to(room.code).emit('playerDisconnected', {
            playerName: socket.playerName,
            players: room.players
          });
        }
      }
      socket.roomCode = null;
    }
  });

  // ---- TEKRAR BAĞLAN ----
  socket.on('rejoinRoom', ({ roomCode, playerName }) => {
    const code = roomCode.toUpperCase();
    const room = rooms.get(code);
    if (!room) { socket.emit('error', { message: 'Oda bulunamadı!' }); return; }

    const existingPlayer = room.players.find(p => p.name === playerName && p.disconnected);
    if (existingPlayer) {
      existingPlayer.id = socket.id;
      existingPlayer.disconnected = false;
      existingPlayer.disconnectedAt = null;
      socket.join(code);
      socket.roomCode = code;
      socket.playerName = playerName;

      socket.emit('rejoinedRoom', {
        roomCode: room.code,
        player: existingPlayer,
        players: room.players,
        status: room.status,
        role: existingPlayer.role,
        word: existingPlayer.word,
        timerDuration: room.timerDuration,
        timerStartedAt: room.timerStartedAt,
        categoryName: getCategoryName(room.category)
      });

      io.to(code).emit('playerReconnected', {
        playerName: existingPlayer.name,
        players: room.players
      });
    } else {
      socket.emit('error', { message: 'Bu isimde kopan bir oyuncu bulunamadı.' });
    }
  });

  // ---- BAĞLANTI KOPTU ----
  socket.on('disconnect', () => {
    console.log('💔 Bağlantı koptu:', socket.id);
    if (socket.roomCode) {
      const room = rooms.get(socket.roomCode);
      if (room) {
        const player = room.players.find(p => p.id === socket.id);
        if (player) {
          player.disconnected = true;
          player.disconnectedAt = Date.now();

          io.to(room.code).emit('playerDisconnected', {
            playerName: player.name,
            players: room.players
          });

          if (room.host === socket.id) {
            const newHost = room.players.find(p => !p.disconnected);
            if (newHost) {
              room.host = newHost.id;
              newHost.isHost = true;
              player.isHost = false;
              io.to(room.code).emit('newHost', {
                hostId: newHost.id,
                hostName: newHost.name,
                players: room.players
              });
            }
          }

          if (room.status === 'waiting') {
            room.players = room.players.filter(p => p.id !== socket.id);
            io.to(room.code).emit('playerJoined', { players: room.players });
          }

          const allDisconnected = room.players.every(p => p.disconnected);
          if (allDisconnected) {
            setTimeout(() => {
              const cr = rooms.get(room.code);
              if (cr && cr.players.every(p => p.disconnected)) {
                rooms.delete(room.code);
                console.log('🗑️ Oda silindi:', room.code);
              }
            }, 60000);
          }

          if (room.status === 'voting' && room.votingState.active) {
            const activePlayers = room.players.filter(p => !p.isEliminated && !p.disconnected);
            const totalVotes = Object.keys(room.votingState.votes).length;
            if (totalVotes >= activePlayers.length) {
              resolveVote(room);
            }
          }
        }
      }
    }
  });
});

// ============================================
// OYLAMA SONUÇLANDIRMA
// ============================================

function resolveVote(room) {
  const votes = room.votingState.votes;
  const agreeCount = Object.values(votes).filter(v => v === 'agree').length;
  const activePlayers = room.players.filter(p => !p.isEliminated);
  const majority = Math.ceil(activePlayers.length / 2);

  const target = room.players.find(p => p.id === room.votingState.target);
  if (!target) {
    room.status = 'playing';
    room.votingState = { initiator: null, target: null, votes: {}, active: false };
    io.to(room.code).emit('voteResult', { eliminated: false });
    return;
  }

  if (agreeCount >= majority) {
    target.isEliminated = true;

    if (target.role === 'spy') {
      const remainingSpies = room.players.filter(p => p.role === 'spy' && !p.isEliminated);
      if (remainingSpies.length === 0) {
        room.status = 'spyGuess';
        io.to(room.code).emit('voteResult', {
          eliminated: true,
          targetId: target.id,
          targetName: target.name,
          targetRole: 'spy',
          spyFound: true
        });
        io.to(target.id).emit('spyLastChance', {
          message: 'Yakalandın! Son bir şansın var: Kelimeyi tahmin et!'
        });
      } else {
        room.status = 'playing';
        room.votingState = { initiator: null, target: null, votes: {}, active: false };
        io.to(room.code).emit('voteResult', {
          eliminated: true,
          targetId: target.id,
          targetName: target.name,
          targetRole: 'spy',
          spyFound: true,
          gameOver: false
        });
      }
    } else {
      const remainingSpies = room.players.filter(p => p.role === 'spy' && !p.isEliminated).length;
      const remainingVillagers = room.players.filter(p => p.role !== 'spy' && !p.isEliminated).length;
      const spiesReachedParity = remainingSpies >= remainingVillagers;

      io.to(room.code).emit('voteResult', {
        eliminated: true,
        targetId: target.id,
        targetName: target.name,
        targetRole: 'villager',
        spyFound: false,
        gameOver: spiesReachedParity
      });

      if (spiesReachedParity) {
        room.status = 'finished';
        room.players.filter(p => p.role === 'spy').forEach(p => p.score++);
        setTimeout(() => {
          io.to(room.code).emit('gameOver', {
            reason: 'spies_reached_parity',
            word: room.currentWord,
            spies: room.players.filter(p => p.role === 'spy').map(p => ({ id: p.id, name: p.name })),
            winner: 'spy',
            eliminatedInnocent: target.name,
            players: room.players
          });
        }, 2500);
      } else {
        room.status = 'playing';
      }
    }
  } else {
    room.status = 'playing';
    room.votingState = { initiator: null, target: null, votes: {}, active: false };
    io.to(room.code).emit('voteResult', {
      eliminated: false,
      targetId: target.id,
      targetName: target.name
    });
  }

  room.votingState = { initiator: null, target: null, votes: {}, active: false };
}

// ============================================
// SUNUCU BAŞLAT
// ============================================

app.get('/health', (req, res) => {
  res.json({ status: 'ok', rooms: rooms.size });
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`📚 Kitap Spy sunucusu çalışıyor: http://localhost:${PORT}`);
  console.log(`📋 Kategoriler: ${getCategoryList().map(c => c.name).join(', ')}`);
});
