#!/usr/bin/env node
// Regenerates the auto-synced "Dépôts publics" table in README.md from the
// live GitHub API (stars, forks, language). Run locally with a GITHUB_TOKEN
// env var, or via the update-readme workflow.

import { readFile, writeFile } from "node:fs/promises";

const USER = "JulesZYTB";
const START = "<!-- REPOS:START -->";
const END = "<!-- REPOS:END -->";

async function fetchPublicRepos() {
  const headers = { "User-Agent": "julesztyb-profile-sync", Accept: "application/vnd.github+json" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

  const repos = [];
  for (let page = 1; page <= 10; page++) {
    const res = await fetch(
      `https://api.github.com/users/${USER}/repos?per_page=100&page=${page}&type=owner&sort=updated`,
      { headers },
    );
    if (!res.ok) throw new Error(`GitHub API error ${res.status}: ${await res.text()}`);
    const batch = await res.json();
    repos.push(...batch);
    if (batch.length < 100) break;
  }

  return repos
    .filter((r) => !r.private && !r.archived && !r.fork && r.name !== USER)
    .sort((a, b) => b.stargazers_count - a.stargazers_count);
}

function renderTable(repos) {
  const rows = repos
    .map((r) => {
      const desc = (r.description ?? "").replace(/\|/g, "/") || "—";
      return `| [${r.name}](${r.html_url}) | ${desc} | ${r.language ?? "—"} | ![stars](https://img.shields.io/github/stars/${USER}/${r.name}?style=flat-square&label=%E2%AD%90) | ![forks](https://img.shields.io/github/forks/${USER}/${r.name}?style=flat-square&label=%F0%9F%8D%B4) |`;
    })
    .join("\n");

  const stamp = new Date().toISOString();
  return [
    START,
    `| Dépôt | Description | Langage | Stars | Forks |`,
    `|---|---|---|---|---|`,
    rows,
    ``,
    `<sub>Auto-généré par \`scripts/sync-repos.mjs\` — dernière exécution : ${stamp}</sub>`,
    END,
  ].join("\n");
}

async function updateFile(path, table) {
  const content = await readFile(path, "utf8");
  const pattern = new RegExp(`${START}[\\s\\S]*?${END}`);
  if (!pattern.test(content)) {
    console.warn(`No ${START}/${END} markers found in ${path}, skipping.`);
    return;
  }
  await writeFile(path, content.replace(pattern, table), "utf8");
  console.log(`Updated ${path}`);
}

const repos = await fetchPublicRepos();
const table = renderTable(repos);

await updateFile(new URL("../README.md", import.meta.url), table);
