// The sim's calendar date (no time zone games: a plain local calendar day). Defaults to today; ?date=YYYY-MM-DD sets
// it; events (Lone Pine Day) change it. Used for seasonal looks: tree phenology on the landmark pine, the holiday star.
const pad = (v) => String(v).padStart(2, '0');
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export class SimDate {
  constructor(iso) {
    this.listeners = [];
    const q = typeof location !== 'undefined' ? (location.search + location.hash).match(/[?&#]date=(\d{4}-\d{2}-\d{2})/) : null;
    this.set(iso || q?.[1] || SimDate.today(), false);
  }

  static today() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }

  set(iso, notify = true) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return false;
    this.y = +m[1]; this.m = +m[2]; this.d = +m[3];
    if (notify) for (const f of this.listeners) f(this);
    return true;
  }

  onChange(f) { this.listeners.push(f); }
  iso() { return `${this.y}-${pad(this.m)}-${pad(this.d)}`; }
  utc() { return Date.UTC(this.y, this.m - 1, this.d); }
  doy() { return Math.round((this.utc() - Date.UTC(this.y, 0, 1)) / 86400000) + 1; }
  weekday() { return new Date(this.utc()).getUTCDay(); }   // 0 = Sunday
  label() { return `${DAYS[this.weekday()]}, ${MONTHS[this.m - 1]} ${this.d}, ${this.y}`; }
  // the holiday lights season in town: the day after Thanksgiving week (from Nov 25) through Twelfth Night (Jan 6)
  christmasSeason() { return (this.m === 11 && this.d >= 25) || this.m === 12 || (this.m === 1 && this.d <= 6); }
}
