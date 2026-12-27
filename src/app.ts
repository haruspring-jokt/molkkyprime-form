import { getPlayerCountNotice, isValidSetScore, validatePlayers, validateScores } from './validation.js';

interface Match {
  gid: string; sec: number; hcid: string; acid: string; hcn: string; acn: string;
  isdone: boolean; year: number; date: string; time: string;
}
interface Player {
  pid: string; playerName: string; cid: string; isActiveYksi: boolean; isActiveKaksi: boolean;
}
interface Meta { season: string; scheduleYksi: Match[]; scheduleKaksi: Match[]; players: Player[] }

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`画面要素 ${id} が見つかりません。`);
  return found as T;
}

const form = element<HTMLFormElement>('form');
const season = element<HTMLSelectElement>('season');
const division = element<HTMLSelectElement>('division');
const home = element<HTMLSelectElement>('home');
const away = element<HTMLSelectElement>('away');
const match = element<HTMLSelectElement>('match');
const homeSets = element<HTMLSelectElement>('home-sets');
const awaySets = element<HTMLSelectElement>('away-sets');
const players = element<HTMLDivElement>('players');
const scores = element<HTMLDivElement>('scores');
const scoreSection = element<HTMLDivElement>('score-section');
const scoreErrors = element<HTMLDivElement>('score-errors');
const formErrors = element<HTMLDivElement>('form-errors');
const dialog = element<HTMLDialogElement>('confirm');
const completion = element<HTMLDialogElement>('complete');
const sendButton = element<HTMLButtonElement>('send');
const sendError = element<HTMLDivElement>('send-error');
let meta: Meta;
const scoreValues: string[][] = [];
let submissionId: string | undefined;

function options(select: HTMLSelectElement, items: [string, string][], placeholder: string, value = '') {
  select.replaceChildren(new Option(placeholder, ''), ...items.map(([id, label]) => new Option(label, id)));
  select.value = items.some(([id]) => id === value) ? value : '';
}

function matches(): Match[] {
  return division.value === 'challenge' ? meta.scheduleKaksi : meta.scheduleYksi;
}

function matchLabel(m: Match): string {
  const date = m.date ? new Date(m.date).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' }) : '日程未定';
  const time = m.time ? new Date(m.time).toLocaleTimeString('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' }) : '';
  return `${m.isdone ? '【終了済】' : ''}${m.gid}_${m.sec}節_${m.hcn}_${m.acn}（${date}${time ? ` ${time}` : ''}）`;
}

function refreshMatches() {
  const list = matches().filter(m => (!home.value || m.hcid === home.value) && (!away.value || m.acid === away.value));
  list.sort((a, b) => {
    const aDate = a.date ? Date.parse(a.date) : Number.POSITIVE_INFINITY;
    const bDate = b.date ? Date.parse(b.date) : Number.POSITIVE_INFINITY;
    return Number(a.isdone) - Number(b.isdone) || aDate - bDate || (a.time || '').localeCompare(b.time || '');
  });
  options(match, list.map(m => [m.gid, matchLabel(m)]), '試合を選択してください', match.value);
  refreshPlayers();
}

function refreshClubs(changed?: 'home' | 'away') {
  const all = matches();
  const homeValue = home.value;
  const awayValue = away.value;
  const clubs = (list: Match[], side: 'home' | 'away'): [string, string][] => {
    const unique = new Map<string, string>();
    for (const m of list) unique.set(side === 'home' ? m.hcid : m.acid, side === 'home' ? m.hcn : m.acn);
    return [...unique].sort((a, b) => a[1].localeCompare(b[1], 'ja'));
  };
  options(home, clubs(all.filter(m => !awayValue || m.acid === awayValue), 'home'), 'すべて', homeValue);
  options(away, clubs(all.filter(m => !home.value || m.hcid === home.value), 'away'), 'すべて', awayValue);
  if (changed === 'away') {
    options(home, clubs(all.filter(m => !away.value || m.acid === away.value), 'home'), 'すべて', homeValue);
  }
  refreshMatches();
}

function selectedMatch(): Match | undefined {
  return matches().find(m => m.gid === match.value);
}

function refreshPlayers() {
  players.replaceChildren();
  const selected = selectedMatch();
  element<HTMLDivElement>('match-warning').hidden = !selected?.isdone;
  if (!selected) {
    players.textContent = '試合を選択すると選手が表示されます。';
    return;
  }
  for (const [side, cid, name] of [['home', selected.hcid, selected.hcn], ['away', selected.acid, selected.acn]] as const) {
    const group = document.createElement('div');
    group.className = 'player-group';
    const heading = document.createElement('strong');
    const count = document.createElement('span');
    count.textContent = ' 0名選択';
    const notice = document.createElement('span');
    notice.className = 'player-warning';
    notice.setAttribute('role', 'status');
    const updateNotice = (selectedCount: number) => {
      const current = getPlayerCountNotice(selectedCount);
      notice.textContent = current?.message ?? '';
      notice.classList.toggle('is-danger', current?.type === 'danger');
      notice.classList.toggle('is-warning', current?.type === 'warning');
    };
    updateNotice(0);
    heading.textContent = `${side === 'home' ? '🔴' : '🔵'} ${name}`;
    heading.append(count);
    group.append(heading, notice);
    const grid = document.createElement('div');
    grid.className = 'player-grid';
    const roster = meta.players.filter(p => p.cid === cid && (division.value === 'challenge' ? p.isActiveKaksi : p.isActiveYksi));
    if (!roster.length) grid.textContent = '有効な選手が見つかりません。';
    for (const p of roster) {
      const label = document.createElement('label');
      label.className = 'checkbox';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.name = `${side}Players`;
      input.value = p.pid;
      input.addEventListener('change', () => {
        label.classList.toggle('is-selected', input.checked);
        const selectedCount = selectedPlayers(side).length;
        count.textContent = ` ${selectedCount}名選択`;
        updateNotice(selectedCount);
      });
      label.append(input, document.createTextNode(` ${p.playerName}`));
      grid.append(label);
    }
    group.append(grid);
    players.append(group);
  }
}

function selectedPlayers(side: string): string[] {
  return [...players.querySelectorAll<HTMLInputElement>(`input[name="${side}Players"]:checked`)].map(input => input.value);
}

function readScores() {
  return [...scores.querySelectorAll<HTMLDivElement>('.score-row')].map(row => {
    const inputs = row.querySelectorAll<HTMLSelectElement>('select');
    return {
      homePoints: inputs[0]?.value === '' ? NaN : Number(inputs[0]?.value),
      awayPoints: inputs[1]?.value === '' ? NaN : Number(inputs[1]?.value)
    };
  });
}

function refreshScores() {
  [...scores.querySelectorAll<HTMLDivElement>('.score-row')].forEach((row, index) => {
    scoreValues[index] = [...row.querySelectorAll<HTMLSelectElement>('select')].map(input => input.value);
  });
  scores.replaceChildren();
  const ready = homeSets.value !== '' && awaySets.value !== '';
  scoreSection.hidden = !ready;
  if (!ready) { scoreErrors.textContent = ''; return; }
  const total = Number(homeSets.value) + Number(awaySets.value);
  for (let i = 0; i < total; i++) {
    const row = document.createElement('div');
    row.className = 'score-row';
    const label = document.createElement('strong');
    label.textContent = String(i + 1);
    row.append(label);
    for (const [side, index] of [['ホーム', 0], ['アウェイ', 1]] as const) {
      const wrapper = document.createElement('div');
      wrapper.className = 'select is-fullwidth';
      const select = document.createElement('select');
      select.required = true;
      select.setAttribute('aria-label', `第${i + 1}セット ${side}得点`);
      select.setAttribute('aria-describedby', 'score-errors');
      select.replaceChildren(...Array.from({ length: 51 }, (_, n) => new Option(String(50 - n), String(50 - n))));
      select.value = scoreValues[i]?.[index] ?? '50';
      select.addEventListener('change', showScoreErrors);
      wrapper.append(select);
      row.append(wrapper);
    }
    scores.append(row);
  }
  showScoreErrors();
}

function showScoreErrors() {
  if (!homeSets.value || !awaySets.value) return;
  const values = readScores();
  scores.querySelectorAll<HTMLDivElement>('.score-row').forEach((row, index) => {
    const score = values[index];
    const invalid = !score || !isValidSetScore(score);
    row.classList.toggle('is-invalid', invalid);
    row.querySelectorAll<HTMLSelectElement>('select').forEach(input => {
      input.setAttribute('aria-invalid', String(invalid));
    });
  });
  scoreErrors.textContent = validateScores(Number(homeSets.value), Number(awaySets.value), values).join('\n');
}

home.addEventListener('change', () => refreshClubs('home'));
away.addEventListener('change', () => refreshClubs('away'));
division.addEventListener('change', () => { home.value = ''; away.value = ''; match.value = ''; refreshClubs(); });
match.addEventListener('change', refreshPlayers);
homeSets.addEventListener('change', refreshScores);
awaySets.addEventListener('change', refreshScores);
element<HTMLButtonElement>('back').addEventListener('click', () => {
  submissionId = undefined;
  dialog.close();
});
element<HTMLButtonElement>('complete-close').addEventListener('click', () => completion.close());
form.addEventListener('input', () => { formErrors.hidden = true; });
form.addEventListener('change', () => { formErrors.hidden = true; });
form.addEventListener('submit', event => {
  event.preventDefault();
  const h = selectedPlayers('home');
  const a = selectedPlayers('away');
  const errors = [...validatePlayers(h, a), ...validateScores(Number(homeSets.value), Number(awaySets.value), readScores())];
  if (!selectedMatch()) errors.unshift('試合を選択してください。');
  formErrors.textContent = errors.join('\n');
  formErrors.hidden = errors.length === 0;
  if (errors.length) { formErrors.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  const names = (ids: string[]) => ids.map(id => meta.players.find(p => p.pid === id)?.playerName ?? id).join('、');
  const points = readScores().map((s, i) => `第${i + 1}セット：${s.homePoints} - ${s.awayPoints}`).join('\n');
  element<HTMLDivElement>('summary').textContent =
    `送信者：${element<HTMLInputElement>('sender').value}\nメール：${element<HTMLInputElement>('email').value}\n試合：${matchLabel(selectedMatch()!)}\nホーム：${names(h)}\nアウェイ：${names(a)}\nセット：${homeSets.value} - ${awaySets.value}\n${points}\n備考：${element<HTMLTextAreaElement>('note').value || 'なし'}`;
  dialog.showModal();
});

sendButton.addEventListener('click', async () => {
  if (sendButton.disabled) return;
  submissionId ??= crypto.randomUUID();
  sendButton.disabled = true;
  sendButton.textContent = '送信中...';
  sendError.hidden = true;
  const selected = selectedMatch();
  if (!selected) {
    sendError.textContent = '試合を選択してください。';
    sendError.hidden = false;
    sendButton.disabled = false;
    sendButton.textContent = '送信する';
    return;
  }
  const payload = {
    submissionId,
    season: meta.season,
    division: division.value,
    matchId: selected.gid,
    senderName: element<HTMLInputElement>('sender').value,
    senderEmail: element<HTMLInputElement>('email').value,
    homeSets: Number(homeSets.value),
    awaySets: Number(awaySets.value),
    sets: readScores(),
    homePlayerIds: selectedPlayers('home'),
    awayPlayerIds: selectedPlayers('away'),
    note: element<HTMLTextAreaElement>('note').value
  };
  try {
    const response = await fetch('/api/submissions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await response.json() as {
      receiptNumber?: string;
      status?: string;
      correction?: string;
      sheetStatus?: string;
      jsonStatus?: string;
      discordStatus?: string;
      message?: string;
      error?: string;
    };
    if (!response.ok && response.status !== 202) {
      throw new Error(result.error || '送信に失敗しました。');
    }
    element<HTMLDivElement>('completion-detail').textContent =
      `受付番号：${result.receiptNumber ?? '確認中'}\n` +
      `受付状態：${result.status ?? '確認中'}\n` +
      `結果速報：${result.sheetStatus ?? '確認中'}\n` +
      `JSON更新：${result.jsonStatus ?? '確認中'}\n` +
      `Discord投稿：${result.discordStatus ?? '確認中'}` +
      (result.message ? `\n備考：${result.message}` : '');
    dialog.close();
    completion.showModal();
    submissionId = undefined;
  } catch (error) {
    sendError.textContent = error instanceof Error ? error.message : '送信に失敗しました。';
    sendError.hidden = false;
  } finally {
    sendButton.disabled = false;
    sendButton.textContent = '送信する';
  }
});

for (const select of [homeSets, awaySets]) options(select, Array.from({ length: 6 }, (_, i) => [String(i), String(i)]), '選択');

try {
  const response = await fetch('/api/meta');
  if (!response.ok) throw new Error('マスターデータを取得できませんでした。');
  meta = await response.json() as Meta;
  season.append(new Option(meta.season, meta.season));
  const params = new URLSearchParams(location.search);
  if (params.get('division') === 'challenge') division.value = 'challenge';
  refreshClubs();
  if ((!params.has('season') || params.get('season') === meta.season) && params.get('match')) {
    match.value = params.get('match') ?? '';
    refreshPlayers();
  }
} catch (error) {
  const alert = element<HTMLDivElement>('load-error');
  alert.textContent = error instanceof Error ? error.message : 'データの読み込みに失敗しました。';
  alert.hidden = false;
  form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement>('input, select, textarea, button').forEach(input => { input.disabled = true; });
}
