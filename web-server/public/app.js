const form = document.querySelector('#filters');
const records = document.querySelector('#records');
const status = document.querySelector('#status');
const error = document.querySelector('#error');
const auto = document.querySelector('#auto');
const next = document.querySelector('#next');
form.elements.date.value = new Date().toISOString().slice(0, 10);
let cursor = null;
let query = new URLSearchParams();
let controller;
const formatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});

function readFilters() {
  const params = new URLSearchParams();
  for (const [key, value] of new FormData(form)) {
    if (value) {
      params.set(key, value);
    }
  }
  return params;
}

async function refresh(paging) {
  if (controller) {
    controller.abort();
  }
  const current = new AbortController();
  controller = current;
  const params = new URLSearchParams(query);
  if (paging && cursor) {
    params.set('cursor', cursor);
  }
  status.textContent = '查询中…';
  next.disabled = true;
  error.textContent = '';
  try {
    const endpoint = new URL('../api/logs', window.location.href);
    endpoint.search = params.toString();
    const response = await fetch(endpoint, { signal: current.signal, cache: 'no-store' });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error);
    }
    records.replaceChildren();
    for (const record of result.items) {
      const row = document.createElement('tr');
      const { time, level, category, ...detail } = record;
      for (const value of [formatter.format(new Date(time)), level, category, JSON.stringify(detail, null, 2)]) {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.append(cell);
      }
      records.append(row);
    }
    cursor = result.nextCursor;
    next.disabled = !cursor;
    status.textContent = `${result.items.length} 条 · ${formatter.format(new Date())} 更新`;
  } catch (failure) {
    if (failure.name !== 'AbortError') {
      status.textContent = '查询失败';
      error.textContent = failure.message;
    }
  } finally {
    if (controller === current) {
      controller = null;
    }
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  query = readFilters();
  cursor = null;
  refresh(false);
});
next.addEventListener('click', () => {
  auto.checked = false;
  refresh(true);
});
auto.addEventListener('change', () => {
  if (auto.checked) {
    refresh(false);
  }
});
setInterval(() => {
  if (auto.checked && !document.hidden && !controller) {
    refresh(false);
  }
}, 5000);
query = readFilters();
refresh(false);
