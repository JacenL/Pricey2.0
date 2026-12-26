function interval(n, total) {
  if (!total) return "0/0";
  const z = 1.96, p = n / total, den = 1 + z * z / total;
  const middle = (p + z * z / (2 * total)) / den;
  const margin = z * Math.sqrt((p * (1 - p) + z * z / (4 * total)) / total) / den;
  const percent = x => (100 * Math.max(0, Math.min(1, x))).toFixed(1);
  return n + "/" + total + " " + percent(p) + "% [" + percent(middle - margin) + ", " + percent(middle + margin) + "]";
}

export function report(results, mixed, jobs) {
  // Each direction gets its own interval. Repeated views are not independent trials.
  for (let turn = 0; turn < (mixed ? 1 : 4); turn++) {
    const label = mixed ? "mixed" : turn * 90;
    const attempted = results.map(row => row[turn]);
    const rows = attempted.filter(row => !row.blocked);
    const blocked = attempted.filter(row => row.blocked);
    console.log(label, "sent", rows.length, "blocked", blocked.length,
      ...["face", "plate", "clean"].flatMap(group => [group, blocked.filter(r => r.group === group).length]));
    if (blocked.length) process.exitCode = 1;

    for (const view of ["whole", "item"]) for (const what of ["face", "plate"]) for (const small of [false, true]) {
      const group = rows.filter(row => row.view === view && row.group === what);
      if (!group.length) continue;
      const set = group.flatMap(row => row.scores).filter(s => s.what === what && s.small === small);
      const covered = set.filter(s => s.share >= .9).length;
      const full = set.filter(s => s.share === 1).length;
      console.log(label, view, group.length, what, small ? "small" : "large", "covered", interval(covered, set.length),
        "missed", set.length - covered, "complete", interval(full, set.length));
    }
    const clean = rows.filter(r => r.group === "clean");
    const wrong = clean.filter(r => r.faces || r.plates).length;
    console.log(label, "clean crops", clean.filter(r => r.view === "item").length, "untouched", interval(clean.length - wrong, clean.length),
      "wrong", interval(wrong, clean.length), "face", clean.filter(r => r.faces).length, "plate", clean.filter(r => r.plates).length);
  }
  times(results, jobs);
}

export function times(results, jobs) {
  const times = results.flat().filter(r => !r.blocked).map(r => r.elapsed).sort((a, b) => a - b);
  if (!times.length) return;
  const percentile = p => Math.round(times[Math.ceil(times.length * p) - 1]);
  console.log("views", results.length, "runs", times.length, "workers", jobs, "ms median", percentile(.5), "p95", percentile(.95));
}
