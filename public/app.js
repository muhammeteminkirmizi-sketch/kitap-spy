// ═══════════════════════════════════════════
// KİTAP CASUS - CLIENT-SIDE LOGIC
// ═══════════════════════════════════════════

const socket = io({
    transports: ['polling', 'websocket'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionAttempts: 10
});

let state = {
    myId: null, myName: null, roomCode: null, isHost: false,
    role: null, word: null, timerMinutes: 5, timerInterval: null,
    timerRemaining: 0, timerDuration: 0, players: [], categories: [],
    selectedCategory: 'karisik', cardSeen: false, round: 0,
    turnOrder: [], currentTurnIndex: 0, myCardVisible: false
};

function showScreen(id) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById(id)?.classList.add('active');
}

let toastTimer = null;
function showToast(msg, type = 'info') {
    const t = document.getElementById('toast');
    t.textContent = msg; t.className = 'toast show ' + type;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 3000);
}

function escapeHtml(text) {
    const d = document.createElement('div'); d.textContent = text; return d.innerHTML;
}

// ═══════════════════════════════════════════
// HOME
// ═══════════════════════════════════════════
function showCreateRoom() {
    const name = document.getElementById('input-name').value.trim();
    if (!name) { showToast('Lütfen bir isim gir!', 'error'); return; }
    state.myName = name;
    document.getElementById('modal-create').classList.remove('hidden');
}
function showJoinRoom() {
    const name = document.getElementById('input-name').value.trim();
    if (!name) { showToast('Lütfen bir isim gir!', 'error'); return; }
    state.myName = name;
    document.getElementById('modal-join').classList.remove('hidden');
    setTimeout(() => document.getElementById('input-room-code').focus(), 100);
}
function closeModals() {
    document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
}
function selectCategory(catId) {
    state.selectedCategory = catId;
    document.querySelectorAll('.category-item').forEach(i => {
        i.classList.toggle('selected', i.dataset.catId === catId);
    });
}
function createRoom() {
    socket.emit('createRoom', { playerName: state.myName, category: state.selectedCategory });
    closeModals();
}
function joinRoom() {
    const code = document.getElementById('input-room-code').value.trim().toUpperCase();
    if (code.length !== 4) { showToast('Oda kodu 4 karakter olmalı!', 'error'); return; }
    socket.emit('joinRoom', { roomCode: code, playerName: state.myName });
    closeModals();
}

document.getElementById('input-room-code')?.addEventListener('keypress', e => { if (e.key === 'Enter') joinRoom(); });
document.getElementById('input-name')?.addEventListener('keypress', e => { if (e.key === 'Enter') document.getElementById('btn-create').focus(); });

// ═══════════════════════════════════════════
// LOBBY
// ═══════════════════════════════════════════
function updateLobby(players) {
    state.players = players;
    const count = players.length;
    document.getElementById('lobby-room-code').textContent = state.roomCode;
    document.getElementById('player-count').textContent = count;
    document.getElementById('count-bar-fill').style.width = `${(count/10)*100}%`;

    const EMOJIS = ['📚','🖊️','📖','🔍','🕵️','📜','🎭','🏆','✨','🌟'];
    document.getElementById('lobby-players').innerHTML = players.map((p,i) => {
        const badges = [];
        if (p.isHost) badges.push('<span class="lobby-player-badge badge-host">Kurucu</span>');
        if (p.id === state.myId) badges.push('<span class="lobby-player-badge badge-you">Sen</span>');
        const scoreBadge = `<span class="player-score" style="margin-left: auto; font-weight: bold; color: var(--gold); border: 1px solid var(--gold); border-radius: 4px; padding: 2px 6px;">Skor: ${p.score || 0}</span>`;
        return `<div class="lobby-player-item" style="display:flex; align-items:center;">
            <div class="lobby-player-avatar">${EMOJIS[i%EMOJIS.length]}</div>
            <div class="lobby-player-name">${escapeHtml(p.name)}</div>
            ${badges.join('')}
            ${scoreBadge}
        </div>`;
    }).join('');

    if (state.isHost) {
        document.getElementById('lobby-host-controls').classList.remove('hidden');
        document.getElementById('lobby-wait-msg').classList.add('hidden');
        const btn = document.getElementById('btn-start-game');
        const badge = document.getElementById('start-badge');
        if (count >= 3) { btn.disabled = false; badge.textContent = `${count} kişi hazır`; badge.style.color = 'var(--success)'; }
        else { btn.disabled = true; badge.textContent = `${3-count} kişi daha gerekli`; badge.style.color = 'var(--text-muted)'; }
    } else {
        document.getElementById('lobby-host-controls').classList.add('hidden');
        document.getElementById('lobby-wait-msg').classList.remove('hidden');
    }
}
function copyRoomCode() {
    if (navigator.clipboard) navigator.clipboard.writeText(state.roomCode).then(() => showToast('Kopyalandı! 📋', 'success'));
    else showToast('Kod: ' + state.roomCode, 'info');
}
function selectTimer(m) {
    state.timerMinutes = m;
    document.querySelectorAll('.timer-btn').forEach(b => b.classList.toggle('active', parseInt(b.dataset.minutes) === m));
}
function startGame() {
    socket.emit('startGame', { roomCode: state.roomCode, timerMinutes: state.timerMinutes });
}

// ═══════════════════════════════════════════
// ROLE CARD
// ═══════════════════════════════════════════
function setupRoleScreen(data) {
    state.role = data.role; state.word = data.word; state.cardSeen = false;
    document.getElementById('seen-total').textContent = data.playerCount;
    document.getElementById('seen-count').textContent = '0';
    const rb = document.getElementById('card-role-badge'), w = document.getElementById('card-word'), e = document.getElementById('card-emoji');
    rb.style.display = 'none';
    if (data.role === 'spy') { w.textContent = 'CASUS'; w.style.color = 'var(--danger)'; w.style.fontSize = '2.5rem'; e.textContent = '🕵️'; }
    else { w.textContent = data.word; w.style.color = 'var(--gold-light)'; w.style.fontSize = '1.8rem'; e.textContent = '📖'; }
    document.getElementById('role-card').classList.remove('flipped');
    document.getElementById('btn-see-card').classList.remove('hidden');
    document.getElementById('btn-ready').classList.add('hidden');
    document.getElementById('card-seen-notice').classList.add('hidden');
    showScreen('screen-role');
}
function showCard() {
    document.getElementById('role-card').classList.add('flipped');
    document.getElementById('btn-see-card').classList.add('hidden');
    document.getElementById('btn-ready').classList.remove('hidden');
}
function markReady() {
    document.getElementById('role-card').classList.remove('flipped');
    document.getElementById('btn-ready').classList.add('hidden');
    document.getElementById('card-seen-notice').classList.remove('hidden');
    if (!state.cardSeen) {
        state.cardSeen = true;
        socket.emit('cardSeen', { roomCode: state.roomCode });
    }
}

// ═══════════════════════════════════════════
// GAME TABLE
// ═══════════════════════════════════════════
function setupGameScreen(data) {
    showScreen('screen-game');
    document.getElementById('game-round').textContent = `Round ${data.round || state.round}`;
    document.getElementById('game-spy-info').textContent = data.spyCount === 1 ? '1 Casus gizleniyor' : `${data.spyCount} Casus gizleniyor`;
    const mr = document.getElementById('my-card-role'), mw = document.getElementById('my-card-word');
    mr.style.display = 'none';
    mw.textContent = state.role === 'spy' ? 'CASUS' : state.word;
    mw.style.color = state.role === 'spy' ? 'var(--danger)' : 'var(--gold-light)';
    mw.style.fontSize = '1.2rem';
    mw.style.fontWeight = '700';
    updateGamePlayers(data.players || state.players);
}
function updateGamePlayers(players) {
    state.players = players;
    const cid = state.turnOrder[state.currentTurnIndex];
    document.getElementById('game-players').innerHTML = players.map(p => {
        const ct = p.id === cid, cls = ['game-player-item'];
        if (ct) cls.push('current-turn'); if (p.isEliminated) cls.push('eliminated'); if (p.disconnected) cls.push('disconnected');
        let st = ''; if (p.isEliminated) st = '❌ Elendi'; else if (p.disconnected) st = '📶 Kopuk'; else if (p.id === state.myId) st = '(Sen)';
        return `<div class="${cls.join(' ')}" style="display:flex; align-items:center;">
            <div class="game-player-avatar">${p.name.charAt(0).toUpperCase()}</div>
            <div class="game-player-name">${escapeHtml(p.name)}</div>
            <span class="player-score" style="margin-left: 8px; font-weight: bold; color: var(--gold); font-size: 0.9rem;">(${p.score || 0})</span>
            <span class="game-player-status" style="margin-left: auto;">${st}</span>
            ${ct && !p.isEliminated ? '<span class="game-player-turn-badge">🎤 Sıra</span>' : ''}
        </div>`;
    }).join('');
}
function toggleMyCard() { state.myCardVisible = !state.myCardVisible; document.getElementById('my-card-popup').classList.toggle('hidden', !state.myCardVisible); }
function nextTurn() { socket.emit('nextTurn', { roomCode: state.roomCode }); }

// TIMER
function startTimer(dur) {
    state.timerDuration = dur; state.timerRemaining = dur;
    const c = document.getElementById('timer-circle'), circ = 2*Math.PI*20;
    c.style.strokeDasharray = circ; c.style.strokeDashoffset = '0';
    clearInterval(state.timerInterval);
    state.timerInterval = setInterval(() => {
        state.timerRemaining--;
        if (state.timerRemaining <= 0) { clearInterval(state.timerInterval); state.timerRemaining = 0; if (state.isHost) socket.emit('timeUp', { roomCode: state.roomCode }); }
        updateTimerDisplay();
    }, 1000);
    updateTimerDisplay();
}
function updateTimerDisplay() {
    const m = Math.floor(state.timerRemaining/60), s = state.timerRemaining%60;
    document.getElementById('timer-text').textContent = `${m}:${s.toString().padStart(2,'0')}`;
    const c = document.getElementById('timer-circle'), circ = 2*Math.PI*20;
    c.style.strokeDashoffset = circ * (1-(state.timerRemaining/state.timerDuration));
    document.getElementById('game-timer').classList.toggle('timer-critical', state.timerRemaining <= 30);
}

// VOTING
function showVoteModal() {
    const ap = state.players.filter(p => !p.isEliminated && !p.disconnected && p.id !== state.myId);
    document.getElementById('vote-target-list').innerHTML = ap.map(p => `
        <div class="vote-target-item" onclick="initiateVote('${p.id}')">
            <div class="vt-avatar">${p.name.charAt(0).toUpperCase()}</div>
            <div class="vt-name">${escapeHtml(p.name)}</div>
            <div class="vt-icon">🎯</div>
        </div>`).join('');
    document.getElementById('modal-vote-target').classList.remove('hidden');
}
function initiateVote(tid) { closeModals(); socket.emit('startVote', { roomCode: state.roomCode, targetId: tid }); }
function setupVoteScreen(data) {
    showScreen('screen-vote');
    document.getElementById('vote-info').textContent = `${data.initiatorName}, ${data.targetName}'i ihbar etti!`;
    document.getElementById('vote-target-name').textContent = data.targetName;
    document.getElementById('vote-target-avatar').textContent = data.targetName.charAt(0).toUpperCase();
    document.getElementById('vote-total').textContent = data.totalVoters;
    document.getElementById('vote-count').textContent = Object.keys(data.votes).length;
    if (data.votes[state.myId]) { document.getElementById('vote-buttons').classList.add('hidden'); document.getElementById('vote-waiting').classList.remove('hidden'); }
    else { document.getElementById('vote-buttons').classList.remove('hidden'); document.getElementById('vote-waiting').classList.add('hidden'); }
}
function castVote(v) { socket.emit('castVote', { roomCode: state.roomCode, vote: v }); document.getElementById('vote-buttons').classList.add('hidden'); document.getElementById('vote-waiting').classList.remove('hidden'); }

// SPY GUESS
function submitSpyGuess() { const g = document.getElementById('input-spy-guess').value.trim(); if (!g) { showToast('Bir kelime gir!', 'error'); return; } socket.emit('spyGuess', { roomCode: state.roomCode, guess: g }); }
function skipSpyGuess() { socket.emit('spySkipGuess', { roomCode: state.roomCode }); }

// RESULT
function setupResultScreen(data) {
    clearInterval(state.timerInterval); showScreen('screen-result');
    const ri = document.getElementById('result-icon'), rt = document.getElementById('result-title'), rs = document.getElementById('result-subtitle');
    const iSpy = state.role === 'spy', sw = data.winner === 'spy';
    if (sw) { if (iSpy) { ri.textContent='🎉'; rt.textContent='Kazandın!'; rs.textContent='Casus olarak herkesi kandırdın!'; } else { ri.textContent='💀'; rt.textContent='Kaybettin!'; rs.textContent='Casus kazandı...'; } }
    else { if (iSpy) { ri.textContent='😱'; rt.textContent='Yakalandın!'; rs.textContent='Köylüler seni buldu!'; } else { ri.textContent='🏆'; rt.textContent='Kazandınız!'; rs.textContent='Casusu buldunuz!'; } }
    document.getElementById('result-word').textContent = data.word;
    document.getElementById('result-spies').textContent = data.spies.map(s => s.name).join(', ');
    const reasons = { 'spy_guessed_word':'🕵️ Casus kelimeyi bildi!', 'spy_failed_guess':'❌ Casus kelimeyi bilemedi.', 'spy_skipped_guess':'🏳️ Casus pas geçti.', 'time_up':'⏰ Süre doldu!', 'spies_reached_parity':'⚖️ Casuslar sayı avantajı yakaladı!' };
    document.getElementById('result-reason').textContent = reasons[data.reason] || data.reason;
    
    // Skor Tablosunu Doldur
    if (data.players) {
        state.players = data.players; // skoru güncelle
        const sortedPlayers = [...data.players].sort((a, b) => (b.score || 0) - (a.score || 0));
        document.getElementById('result-score-list').innerHTML = sortedPlayers.map(p => `
            <div style="display:flex; justify-content:space-between; padding: 6px 12px; background: var(--bg-card); border-radius: var(--radius-sm);">
                <span>${p.id === state.myId ? '(Sen) ' : ''}${escapeHtml(p.name)}</span>
                <span style="color:var(--gold); font-weight:bold;">${p.score || 0} Puan</span>
            </div>
        `).join('');
    }

    if (state.isHost) { document.getElementById('result-host-controls').classList.remove('hidden'); document.getElementById('result-wait-msg').classList.add('hidden'); }
    else { document.getElementById('result-host-controls').classList.add('hidden'); document.getElementById('result-wait-msg').classList.remove('hidden'); }
}
function newRound() { socket.emit('newRound', { roomCode: state.roomCode, timerMinutes: state.timerMinutes }); }
function resetGame() { socket.emit('newRound', { roomCode: state.roomCode, timerMinutes: state.timerMinutes, resetScores: true }); }
function returnToLobby() { socket.emit('returnToLobby', { roomCode: state.roomCode }); }
function leaveRoom() { 
    socket.emit('leaveRoom');
    state.roomCode = null; state.isHost = false; state.role = null; state.players = [];
    clearInterval(state.timerInterval);
    showScreen('screen-home'); 
}

// ═══════════════════════════════════════════
// SOCKET EVENTS
// ═══════════════════════════════════════════
socket.on('connect', () => { state.myId = socket.id; if (state.roomCode && state.myName) socket.emit('rejoinRoom', { roomCode: state.roomCode, playerName: state.myName }); });
socket.on('disconnect', () => showToast('Bağlantı koptu! Yeniden bağlanılıyor...', 'error'));
socket.on('categoryList', cats => {
    state.categories = cats;
    document.getElementById('category-grid').innerHTML = cats.map(c => `
        <div class="category-item ${c.id==='karisik'?'selected':''}" data-cat-id="${c.id}" onclick="selectCategory('${c.id}')">
            <span class="cat-emoji">${c.icon || c.emoji || '🎲'}</span><span>${c.name}</span>
        </div>`).join('');
});
socket.on('roomCreated', d => { state.roomCode=d.roomCode; state.isHost=true; state.myId=socket.id; updateLobby(d.players); showScreen('screen-lobby'); showToast('Oda oluşturuldu! 🎉','success'); });
socket.on('joinedRoom', d => { state.roomCode=d.roomCode; state.isHost=false; state.myId=socket.id; updateLobby(d.players); showScreen('screen-lobby'); showToast('Odaya katıldın! ✅','success'); });
socket.on('playerJoined', d => { updateLobby(d.players); if(d.newPlayer) showToast(`${d.newPlayer} katıldı! 👋`,'info'); });
socket.on('playerDisconnected', d => { showToast(`${d.playerName} ayrıldı! 👋`,'info'); if(d.players){ state.players=d.players; if(document.getElementById('screen-lobby').classList.contains('active')) updateLobby(d.players); if(document.getElementById('screen-game').classList.contains('active')) updateGamePlayers(d.players); }});
socket.on('newHost', d => { if(d.hostId===state.myId){state.isHost=true; showToast('Artık sen kurucusun! 👑','info');} state.players=d.players; if(document.getElementById('screen-lobby').classList.contains('active')) updateLobby(d.players); });
socket.on('playerReconnected', d => { showToast(`${d.playerName} döndü! ✅`,'success'); if(d.players){state.players=d.players; if(document.getElementById('screen-game').classList.contains('active')) updateGamePlayers(d.players);} });
socket.on('gameStarted', d => { state.round=d.round; setupRoleScreen(d); });
socket.on('playerSeenCard', d => { state.players.forEach(p => { if(p.id===d.playerId) p.hasSeenCard=true; }); document.getElementById('seen-count').textContent = state.players.filter(p=>p.hasSeenCard).length; });
socket.on('timerStart', d => { state.turnOrder=d.turnOrder; state.currentTurnIndex=d.currentTurnIndex; setupGameScreen({round:state.round, spyCount:state.players.length>=8?2:1, players:state.players}); startTimer(d.duration); const tp=state.players.find(p=>p.id===d.currentTurnPlayer); if(tp) document.getElementById('turn-name').textContent=tp.name; });
socket.on('turnChanged', d => { state.currentTurnIndex=d.currentTurnIndex; const tp=state.players.find(p=>p.id===d.currentTurnPlayer); if(tp){document.getElementById('turn-name').textContent=tp.name; updateGamePlayers(state.players);} });
socket.on('voteStarted', d => { clearInterval(state.timerInterval); setupVoteScreen(d); });
socket.on('voteUpdate', d => { document.getElementById('vote-count').textContent=d.totalVotes; document.getElementById('vote-total').textContent=d.totalVoters; });
socket.on('voteResult', d => {
    if(d.eliminated){ if(d.spyFound) showToast(`${d.targetName} CASUS çıktı! 🕵️`,'success'); else showToast(`${d.targetName} masumdu! 😱`,'error'); }
    else showToast(`${d.targetName} kurtuldu. Oylama reddedildi.`,'info');
    if(d.eliminated&&d.targetId){const t=state.players.find(p=>p.id===d.targetId); if(t)t.isEliminated=true; updateGamePlayers(state.players);}
    if(d.gameOver===false||!d.eliminated){showScreen('screen-game'); if(state.timerRemaining>0) startTimer(state.timerRemaining);}
});
socket.on('spyLastChance', () => { showScreen('screen-spy-guess'); document.getElementById('input-spy-guess').value=''; setTimeout(()=>document.getElementById('input-spy-guess').focus(),300); });
socket.on('gameOver', d => setupResultScreen(d));
socket.on('returnedToLobby', d => { clearInterval(state.timerInterval); state.role=null; state.word=null; state.cardSeen=false; updateLobby(d.players); showScreen('screen-lobby'); showToast('Lobiye dönüldü!','info'); });
socket.on('rejoinedRoom', d => { state.roomCode=d.roomCode; state.isHost=d.player.isHost; state.role=d.role; state.word=d.word; state.players=d.players; if(d.status==='waiting'){updateLobby(d.players);showScreen('screen-lobby');} else if(d.status==='playing'){setupGameScreen({round:state.round,spyCount:d.players.length>=8?2:1,players:d.players}); if(d.timerStartedAt){const el=Math.floor((Date.now()-d.timerStartedAt)/1000); startTimer(Math.max(0,d.timerDuration-el));}} showToast('Yeniden bağlandın! ✅','success'); });
socket.on('error', d => showToast(d.message, 'error'));

document.getElementById('input-spy-guess')?.addEventListener('keypress', e => { if(e.key==='Enter') submitSpyGuess(); });
window.addEventListener('beforeunload', e => { if(state.roomCode){e.preventDefault(); e.returnValue='';} });
console.log('📚 Kitap Casus yüklendi!');
