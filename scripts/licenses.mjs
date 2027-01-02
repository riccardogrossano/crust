// Collects the licenses of the libraries inside the app, which must come with every copy of it.
// Runs before each build: see `beforeBuildCommand` in tauri.conf.json.
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

const OUTPUT = 'src-tauri/licenses.txt';

const run = (command, ...args) =>
  execFileSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 28 });

/** The Rust libraries compiled into the app for this system. */
const crates = () => {
  // Tauri says which system it is building for.
  const target =
    process.env.TAURI_ENV_TARGET_TRIPLE ??
    run('rustc', '-vV').match(/^host: (.+)$/m)[1];
  const { packages, resolve } = JSON.parse(
    run(
      'cargo',
      ...['metadata', '--format-version', '1', '--locked'],
      ...[
        '--filter-platform',
        target,
        '--manifest-path',
        'src-tauri/Cargo.toml',
      ],
    ),
  );
  const nodes = new Map(resolve.nodes.map(node => [node.id, node]));
  const used = new Set();
  const visit = id => {
    if (used.has(id)) return;
    used.add(id);
    for (const { pkg, dep_kinds } of nodes.get(id).deps)
      // Tools used only to build or test are not in the app.
      if (dep_kinds.some(({ kind }) => kind === null)) visit(pkg);
  };
  visit(resolve.root);
  return packages
    .filter(({ id }) => used.has(id) && id !== resolve.root)
    .map(({ name, version, license, authors, repository, manifest_path }) => ({
      ...{ name, version, license, authors, repository },
      folder: dirname(manifest_path),
    }));
};

const npmPackages = () =>
  Object.entries(JSON.parse(readFileSync('package-lock.json', 'utf8')).packages)
    .filter(([path, { dev }]) => path && !dev)
    .map(([folder]) => {
      const file = readFileSync(join(folder, 'package.json'), 'utf8');
      const { name, version, license, author, repository } = JSON.parse(file);
      const authors = author ? [author.name ?? author] : [];
      const url = repository?.url ?? repository;
      return { name, version, license, authors, repository: url, folder };
    });

const texts = folder =>
  readdirSync(folder)
    .filter(name => /^(licen[cs]e|copying|notice|unlicense)/i.test(name))
    .map(name => join(folder, name))
    .filter(path => statSync(path).isFile())
    .map(path => readFileSync(path, 'utf8').replaceAll('\r\n', '\n').trim())
    .filter(Boolean);

// Many libraries share the same text: each one is written once.
const groups = new Map();
const without = [];
for (const library of [...crates(), ...npmPackages()]) {
  const { name, version, license, authors, repository, folder } = library;
  const about = [license ?? 'see text', repository].filter(Boolean).join(', ');
  const title = `${name} ${version} (${about})`;
  const found = texts(folder);
  if (!found.length) without.push({ title, license, authors });
  for (const text of found)
    groups.set(text, [...(groups.get(text) ?? []), title]);
}

// Some declare a license without its text: they get the standard one, taken from the others.
const STANDARD = {
  MIT: /Permission is hereby granted, free of charge/,
  'BSD-3-Clause': /Neither the name/,
  'MPL-2.0': /^Mozilla Public License Version 2\.0/,
  'Apache-2.0': /^\s*Apache License\s+Version 2\.0[^]*END OF TERMS/,
  Zlib: /This software is provided 'as-is'/,
};
for (const { title, license, authors } of without) {
  const known = Object.keys(STANDARD).find(id => license?.includes(id));
  const [text] = [...groups.keys()]
    .filter(text => STANDARD[known]?.test(text))
    .sort((a, b) => a.length - b.length);
  if (!text) throw new Error(`No license text for ${title}`);
  const body = text.replace(/^.*copyright (\(c\)|©|\d).*\n+/gim, '');
  const owner = `Copyright (c) ${authors.join(', ') || 'the authors of the library'}`;
  // These two are the same for everyone, without the name of an owner.
  const shared = known === 'MPL-2.0' || known === 'Apache-2.0';
  const standard = shared ? text : `${owner}\n\n${body}`;
  groups.set(standard, [...(groups.get(standard) ?? []), title]);
}

const line = '='.repeat(80);
const sections = [...groups].map(([text, titles]) =>
  [line, ...titles.sort(), line, '', text].join('\n'),
);
const intro =
  'Crust includes the following libraries, each under its own license.';
// Written by scripts/ffmpeg.sh, for the apps that include it.
const FFMPEG = 'src-tauri/binaries/licenses.txt';
if (existsSync(FFMPEG))
  sections.push(`${line}\n${readFileSync(FFMPEG, 'utf8')}`);
writeFileSync(OUTPUT, [intro, ...sections].join('\n\n') + '\n');
console.log(`${OUTPUT}: ${groups.size} license texts`);
