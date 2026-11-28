const symbols = {
  search: 'M21 21l-5-5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0z',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z M12 6v6l4 2',
  upload: 'M12 16V3m-5 5 5-5 5 5 M4 15v5h16v-5',
  trash: 'M4 6h16 M9 6V3h6v3 M6 6l1 15h10l1-15',
  check: 'm4 12 5 5L20 6',
  courses: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  gradebooks: 'M3 3h18v18H3z M3 10h18 M3 15h18 M10 3v18',
  works: 'M6 2h9l4 4v16H6z M14 2v5h5 M9 12h7 M9 16h6',
  queues: 'M8 6h13 M8 12h13 M8 18h13 M3 6h1 M3 12h1 M3 18h1',
  logout: 'M9 3H4v18h5 M9 12h12 M16 7l5 5-5 5',
  next: 'm9 5 7 7-7 7',
  panel: 'M5 3.5h14a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3v-11a3 3 0 0 1 3-3z M8.5 3.5v17',
  stats: 'M3 3v18h18 M7 16v-4 M12 16V7 M17 16v-7',
  rechecks: 'M20 10a8 8 0 1 0-2 8 M20 4v6h-6',
  members: 'M15 21v-2a5 5 0 0 0-5-5H8a5 5 0 0 0-5 5v2 M9 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7 M16 4a3.5 3.5 0 0 1 0 6 M18 14a5 5 0 0 1 3 5v2',
  plus: 'M12 5v14 M5 12h14',
};

export function Icon({ name }) {
  return <svg className="dash-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={symbols[name]} /></svg>;
}

export function initials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toLocaleUpperCase('ru');
}
