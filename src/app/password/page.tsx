type Query = Promise<Record<string, string | string[] | undefined>>;

function message(problem: unknown, minutes: unknown): string | null {
  if (problem === "wrong") return "That is not the password. Try again.";
  if (problem === "blocked") {
    const left = Math.min(15, Math.max(1, Number.parseInt(String(minutes), 10) || 15));
    return `Too many tries. Wait ${left} ${left === 1 ? "minute" : "minutes"}, then try again.`;
  }
  return problem === "down" ? "The site cannot check passwords right now. Try again in a minute." : null;
}

/** Plain on purpose. The look comes with the other screens. */
export default async function PasswordPage({ searchParams }: { searchParams: Query }) {
  const { problem, minutes } = await searchParams;
  const text = message(problem, minutes);
  return (
    <main>
      <h1>Pricey 2.0</h1>
      <form method="post" action="/api/password">
        <label htmlFor="password">Password</label>
        <input id="password" name="password" type="password" autoComplete="current-password" maxLength={200} required autoFocus aria-describedby={text ? "problem" : undefined} />
        <button type="submit">Come in</button>
        {text && <p id="problem" role="alert">{text}</p>}
      </form>
    </main>
  );
}
