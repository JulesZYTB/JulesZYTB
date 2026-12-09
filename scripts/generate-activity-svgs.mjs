#!/usr/bin/env node
// Generates two all-time (not just last ~90 days) activity SVGs from the
// GitHub GraphQL API, aggregated across EVERY repository contributed to
// (own repos, BloumeSAS org repos, colleagues' repos — anything commits
// were made to), not just repos owned by this account:
//   - assets/stat-top-repos.svg      — top repos by all-time commit count
//   - assets/stat-top-languages.svg  — all-time commits by primary language
//
// contributionsCollection only accepts a 1-year range, so this loops over
// every year since account creation and sums the per-repo commit counts.
// Private repos are never named: they are merged into "PRIVATED-REPO",
// matching the privacy convention used on the portfolio stats pipeline.

import { writeFile } from "node:fs/promises";

const USER = "JulesZYTB";
const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;

if (!token) {
  console.error("GITHUB_TOKEN (or GH_TOKEN) not set.");
  process.exit(1);
}

async function gql(query, variables = {}) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "juleszytb-profile-activity-svgs",
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(JSON.stringify(json.errors));
  return json.data;
}

async function fetchAllTimeCommitsByRepo() {
  const { user } = await gql(
    `query($login: String!) { user(login: $login) { createdAt } }`,
    { login: USER },
  );
  const startYear = new Date(user.createdAt).getUTCFullYear();
  const endYear = new Date().getUTCFullYear();

  const repoCommits = new Map(); // label -> { commits, language, color }

  for (let year = startYear; year <= endYear; year++) {
    const data = await gql(
      `query($login: String!, $from: DateTime!, $to: DateTime!) {
        user(login: $login) {
          contributionsCollection(from: $from, to: $to) {
            commitContributionsByRepository(maxRepositories: 100) {
              repository {
                nameWithOwner
                isPrivate
                isFork
                primaryLanguage { name color }
              }
              contributions { totalCount }
            }
          }
        }
      }`,
      { login: USER, from: `${year}-01-01T00:00:00Z`, to: `${year}-12-31T23:59:59Z` },
    );

    for (const item of data.user.contributionsCollection.commitContributionsByRepository) {
      const repo = item.repository;
      if (repo.isFork) continue;
      const label = repo.isPrivate ? "PRIVATED-REPO" : repo.nameWithOwner;
      const existing = repoCommits.get(label) ?? {
        commits: 0,
        language: repo.isPrivate ? null : repo.primaryLanguage?.name ?? null,
        color: repo.isPrivate ? null : repo.primaryLanguage?.color ?? null,
      };
      existing.commits += item.contributions.totalCount;
      repoCommits.set(label, existing);
    }
  }

  return repoCommits;
}

function aggregateLanguages(repoCommits) {
  const byLanguage = new Map();
  for (const { commits, language, color } of repoCommits.values()) {
    const key = language ?? "Autre / privé";
    const existing = byLanguage.get(key) ?? { commits: 0, color: color ?? "#64748b" };
    existing.commits += commits;
    byLanguage.set(key, existing);
  }
  return [...byLanguage.entries()]
    .map(([name, v]) => ({ name, ...v }))
    .sort((a, b) => b.commits - a.commits);
}

function escapeXml(str) {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function renderBarChart({ title, subtitle, rows, barColor }) {
  const width = 580;
  const rowHeight = 30;
  const chartTop = 76;
  const height = chartTop + rows.length * rowHeight + 20;
  const maxValue = Math.max(...rows.map((r) => r.value), 1);
  const barMaxWidth = 330;
  const labelX = 28;
  const barX = 230;

  const bars = rows
    .map((row, i) => {
      const y = chartTop + i * rowHeight;
      const barWidth = Math.max((row.value / maxValue) * barMaxWidth, 3);
      const color = row.color ?? barColor;
      return `
      <text x="${labelX}" y="${y + 14}" font-size="13" fill="#e2e8f0">${escapeXml(row.name)}</text>
      <rect x="${barX}" y="${y + 2}" width="${barWidth}" height="12" rx="6" fill="${color}" />
      <text x="${barX + barWidth + 10}" y="${y + 12}" font-size="12" fill="#94a3b8">${row.value.toLocaleString("fr-FR")}</text>`;
    })
    .join("\n");

  return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" font-family="'Segoe UI', Helvetica, Arial, sans-serif">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0d0f1a"/>
      <stop offset="100%" stop-color="#15132a"/>
    </linearGradient>
    <clipPath id="clip"><rect width="${width}" height="${height}" rx="18"/></clipPath>
  </defs>
  <g clip-path="url(#clip)"><rect width="${width}" height="${height}" fill="url(#bg)"/></g>
  <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="18" fill="none" stroke="#2d2b4a"/>
  <text x="28" y="34" font-size="18" font-weight="800" fill="#f8fafc">${escapeXml(title)}</text>
  <text x="28" y="54" font-size="12" fill="#94a3b8">${escapeXml(subtitle)}</text>
  ${bars}
</svg>
`;
}

const repoCommits = await fetchAllTimeCommitsByRepo();

const topRepos = [...repoCommits.entries()]
  .map(([name, v]) => ({ name, value: v.commits }))
  .sort((a, b) => b.value - a.value)
  .slice(0, 8);

const topLanguages = aggregateLanguages(repoCommits)
  .slice(0, 8)
  .map((l) => ({ name: l.name, value: l.commits, color: l.color }));

const totalCommits = topRepos.reduce((sum, r) => sum + r.value, 0) || 1;

const repoChart = renderBarChart({
  title: "Commits all-time par dépôt",
  subtitle: "Tous les dépôts où j'ai contribué (perso, Bloume SAS, collègues) — pas seulement les 90 derniers jours",
  rows: topRepos,
  barColor: "#60a5fa",
});

const langChart = renderBarChart({
  title: "Commits all-time par langage",
  subtitle: "Agrégé sur tous les dépôts contribués, toutes années confondues",
  rows: topLanguages,
  barColor: "#a78bfa",
});

await writeFile(new URL("../assets/stat-top-repos.svg", import.meta.url), repoChart, "utf8");
await writeFile(new URL("../assets/stat-top-languages.svg", import.meta.url), langChart, "utf8");

console.log(`Wrote assets/stat-top-repos.svg and assets/stat-top-languages.svg`);
console.log(`Repos aggregated: ${repoCommits.size}, total commits in top 8: ${totalCommits}`);
