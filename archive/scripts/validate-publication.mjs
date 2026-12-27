#!/usr/bin/env node
import { readdir, readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { releaseEligibilityIssues } from "../src/data/publication-eligibility.ts";

async function main() {
  const directory = resolve(process.argv[2] ?? "src/data/investigations");
  const validator = resolve("scripts/validate-investigation.mjs");
  const files = (await readdir(directory)).filter((name) => name.endsWith(".json")).sort();
  const errors = [];
  const seenIds = new Map();
  const seenSlugs = new Map();
  let eligible = 0;

  for (const name of files) {
    const path = join(directory, name);
    let dossier;
    try {
      dossier = JSON.parse(await readFile(path, "utf8"));
    } catch (error) {
      errors.push(name + ": invalid JSON (" + error.message + ")");
      continue;
    }

    if (typeof dossier.id === "string" && dossier.id.trim()) {
      if (seenIds.has(dossier.id)) errors.push(name + ": duplicate dossier id '" + dossier.id + "' also used by " + seenIds.get(dossier.id));
      else seenIds.set(dossier.id, name);
    }
    if (typeof dossier.slug === "string" && dossier.slug.trim()) {
      if (seenSlugs.has(dossier.slug)) errors.push(name + ": duplicate dossier slug '" + dossier.slug + "' also used by " + seenSlugs.get(dossier.slug));
      else seenSlugs.set(dossier.slug, name);
    }

    if (!["Approved", "Published"].includes(dossier.status)) {
      console.log("SKIP " + name + ": status '" + dossier.status + "' is not release-approved");
      continue;
    }

    eligible++;
    errors.push(...releaseEligibilityIssues(dossier, name));

    const result = spawnSync(process.execPath, [validator, path, "--strict-publication"], { encoding: "utf8" });
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.status !== 0) errors.push(name + ": strict dossier validation failed");
  }

  if (errors.length) {
    for (const error of errors) console.error("PUBLICATION ERROR: " + error);
    console.error("Publication gate failed with " + errors.length + " issue(s).");
    process.exit(1);
  }
  console.log("Publication gate passed. " + eligible + " approved release candidate(s) checked; non-approved and training records remain excluded.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
