export function formatGithubStars(stars: number): string | null {
  if (!Number.isFinite(stars) || stars < 10) return null;
  return stars < 1000 ? String(Math.floor(stars)) : `${Math.floor(stars / 1000)}k+`;
}

// Runs at build time, so each deploy picks up the current count.
async function fetchGithubStars(): Promise<string | null> {
  const token = process.env.GITHUB_TOKEN;
  try {
    const response = await fetch("https://api.github.com/repos/reonokiy/covecode", {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) throw new Error(`GitHub API responded ${response.status}`);
    const { stargazers_count: stars } = (await response.json()) as { stargazers_count: number };
    return formatGithubStars(stars);
  } catch (error) {
    console.warn("Could not fetch GitHub stars", error);
    return null;
  }
}

export const MARKETING_STATS = {
  githubStars: await fetchGithubStars(),
} as const;
