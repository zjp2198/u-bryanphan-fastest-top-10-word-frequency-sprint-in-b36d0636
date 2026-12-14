// Top-10 word frequency, fastest-exact kernel.
// Byte scan over the input buffer; no string is allocated per occurrence.
// Words of <=3 letters count in a direct array indexed by their base-32
// code. Words of 4..10 letters are encoded exactly as a base-32 number
// (left-aligned, so numeric order is lexicographic order) and counted in a
// custom open-addressing hash table keyed by that number. Longer words use
// the same table keyed by a rolling hash over every byte past the tenth,
// with full byte comparison on a hash hit, so hash collisions (including
// crafted ones) never merge distinct words. The best ten are kept by
// insertion: count descending, then word ascending.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

// LA[len] = 32^(10-len): left-aligns a len-letter base-32 code.
const LA = [0, 35184372088832, 1099511627776, 34359738368, 1073741824,
  33554432, 1048576, 32768, 1024, 32, 1];
// POW32[q] = 32^(9-q): place value of the q-th letter in a left-aligned code.
const POW32 = [35184372088832, 1099511627776, 34359738368, 1073741824,
  33554432, 1048576, 32768, 1024, 32, 1];

function solve(buf) {
  const n = buf.length;
  let cap = 1024;
  while (cap < 131072 && cap * 8 < n) cap *= 2;
  let mask = cap - 1;
  let keys = new Float64Array(cap);   // short: left-aligned code; long: first-10 code
  let lens = new Int32Array(cap);     // 0 = empty slot
  let starts = new Int32Array(cap);
  let counts = new Int32Array(cap);
  let hashes = new Uint32Array(cap);
  let distinct = 0;
  const dc = new Int32Array(27483);   // direct counts, words of <=3 letters
  const dStart = new Int32Array(27483);
  const used = [];

  function grow() {
    const ok = keys, ol = lens, os = starts, oc = counts, oh = hashes;
    cap *= 2; mask = cap - 1;
    keys = new Float64Array(cap); lens = new Int32Array(cap);
    starts = new Int32Array(cap); counts = new Int32Array(cap);
    hashes = new Uint32Array(cap);
    for (let s = 0; s < ol.length; s++) {
      if (!ol[s]) continue;
      let idx = oh[s] & mask;
      while (lens[idx]) idx = (idx + 1) & mask;
      keys[idx] = ok[s]; lens[idx] = ol[s]; starts[idx] = os[s];
      counts[idx] = oc[s]; hashes[idx] = oh[s];
    }
  }

  let i = 0;
  while (i < n) {
    let c = buf[i] - 97;
    if (c < 0 || c > 25) { i++; continue; }
    const start = i;
    let code = 0, len = 0, h = 0;
    while (i < n && len < 10) {
      c = buf[i] - 97;
      if (c < 0 || c > 25) break;
      code = code * 32 + c + 1; len++; i++;
    }
    if (i < n) {
      c = buf[i] - 97;
      if (c >= 0 && c < 26) {           // word continues past 10 letters
        h = (code ^ 10) >>> 0;
        while (i < n) {
          c = buf[i] - 97;
          if (c < 0 || c > 25) break;
          h = (Math.imul(h, 33) ^ buf[i]) >>> 0; len++; i++;
        }
      }
    }
    if (len <= 3) {
      if (dc[code] === 0) { used.push(code); dStart[code] = start; }
      dc[code]++;
      continue;
    }
    let key;
    if (len <= 10) {
      key = code * LA[len];
      h = Math.imul(code ^ len, 0x9e3779b1); h ^= h >>> 15;
    } else {
      key = code; h ^= h >>> 15;
    }
    let idx = h & mask;
    for (;;) {
      const l = lens[idx];
      if (l === 0) {
        lens[idx] = len; keys[idx] = key; starts[idx] = start;
        counts[idx] = 1; hashes[idx] = h;
        if (++distinct > cap * 0.7) grow();
        break;
      }
      if (len <= 10) {
        if (l <= 10 && keys[idx] === key) { counts[idx]++; break; }
      } else if (l === len) {
        const s0 = starts[idx];
        let eq = 1;
        for (let j = 0; j < len; j++) {
          if (buf[s0 + j] !== buf[start + j]) { eq = 0; break; }
        }
        if (eq) { counts[idx]++; break; }
      }
      idx = (idx + 1) & mask;
    }
  }

  // Best ten, parallel arrays, sorted count desc then word asc.
  const tKey = new Float64Array(10), tCnt = new Int32Array(10);
  const tStart = new Int32Array(10), tLen = new Int32Array(10);
  let tN = 0;
  function consider(key, cnt, start, len) {
    if (tN === 10) {
      const lc = tCnt[9];
      if (cnt < lc) return;
      if (cnt === lc) {
        if (len <= 10 && tLen[9] <= 10) { if (key >= tKey[9]) return; }
        else {
          const m = Math.min(len, tLen[9]);
          let cmp = 0;
          for (let j = 0; j < m; j++) {
            const d = buf[start + j] - buf[tStart[9] + j];
            if (d) { cmp = d; break; }
          }
          if (cmp > 0 || (cmp === 0 && len >= tLen[9])) return;
        }
      }
    }
    let j = tN < 10 ? tN : 9;
    while (j > 0) {
      const pc = tCnt[j - 1];
      if (pc > cnt) break;
      if (pc === cnt) {
        let pLess;
        if (len <= 10 && tLen[j - 1] <= 10) pLess = tKey[j - 1] < key;
        else {
          const m = Math.min(len, tLen[j - 1]);
          pLess = tLen[j - 1] < len;
          for (let q = 0; q < m; q++) {
            const d = buf[tStart[j - 1] + q] - buf[start + q];
            if (d) { pLess = d < 0; break; }
          }
        }
        if (pLess) break;
      }
      tKey[j] = tKey[j - 1]; tCnt[j] = pc;
      tStart[j] = tStart[j - 1]; tLen[j] = tLen[j - 1];
      j--;
    }
    tKey[j] = key; tCnt[j] = cnt; tStart[j] = start; tLen[j] = len;
    if (tN < 10) tN++;
  }
  for (let s = 0; s < cap; s++) {
    if (lens[s]) consider(keys[s], counts[s], starts[s], lens[s]);
  }
  for (const code of used) {
    const len = code < 27 ? 1 : code < 859 ? 2 : 3;
    consider(code * LA[len], dc[code], dStart[code], len);
  }

  let out = '';
  for (let j = 0; j < tN; j++) {
    let w;
    if (tLen[j] <= 10) {
      w = '';
      const key = tKey[j];
      for (let q = 0; q < tLen[j]; q++) {
        w += String.fromCharCode(96 + (Math.floor(key / POW32[q]) % 32));
      }
    } else {
      w = buf.toString('latin1', tStart[j], tStart[j] + tLen[j]);
    }
    out += w + ' ' + tCnt[j] + '\n';
  }
  return out;
}

let staged = null;
try {
  for (const name of readdirSync('/input')) {
    if (name.endsWith('.in')) { staged = name.slice(0, -3); break; }
  }
} catch { /* no staged input: fall through to stdin */ }
if (staged !== null) {
  writeFileSync('/output/' + staged + '.out',
    solve(readFileSync('/input/' + staged + '.in')));
} else {
  process.stdout.write(solve(readFileSync(0)));
}
