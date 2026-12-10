<h1>pi-tools</h1>

<p>Personal <a href="https://pi.dev">Pi</a> (<code>@earendil-works/pi-coding-agent</code>) customizations, packaged so they can be installed on any machine with one command.</p>

<h2>Contents</h2>

<table>
<thead><tr><th>Resource</th><th>What it does</th></tr></thead>
<tbody>
<tr><td><code>extensions/usage.ts</code></td><td><code>/usage</code> — session cost and token report. <code>/usage</code> covers the current branch (what the model actually sees); <code>/usage all</code> includes every entry in the session file, including abandoned branches. Includes per-model breakdown, cache hit rate, blended $/M rate, and live context usage.</td></tr>
<tr><td><code>extensions/exit-alias.ts</code></td><td><code>/exit</code> — alias for the built-in <code>/quit</code> (calls <code>ctx.shutdown()</code>).</td></tr>
</tbody>
</table>

<h2>Install</h2>

<pre><code># pinned to the v1 tag
pi install git:github.com/hydropump5/pi-tools@v1

# unpinned (tracks the default branch)
pi install git:github.com/hydropump5/pi-tools

# try without touching settings
pi -e git:github.com/hydropump5/pi-tools@v1</code></pre>

<p>Then <code>pi list</code> to confirm, and <code>/reload</code> in an open session to pick the extensions up.</p>

<h2>Update</h2>

<pre><code>pi update git:github.com/hydropump5/pi-tools   # one package
pi update --extensions                          # every installed package</code></pre>

<p>A pinned git ref (tag or commit) is not moved by an update; to follow new work, re-install with the new tag or drop the ref.</p>

<h2>Do not double-load</h2>

<p>Once this package is installed, do not also keep copies in <code>~/.pi/agent/extensions/</code> — the same command or handler would be registered twice. The package is the single source of truth; edit here, commit, then <code>pi update</code>.</p>

<h2>Settings are not part of the package</h2>

<p>Packages carry extensions, skills, prompt templates, and themes only. Model defaults and other preferences live in <code>~/.pi/agent/settings.json</code> and must be copied by hand. <code>settings.example.json</code> holds the personal defaults used alongside this package.</p>

<p>Never commit <code>auth.json</code> or anything else holding credentials.</p>

<h2>Development</h2>

<pre><code># load the working tree without installing it
pi -e ./extensions/usage.ts

# or install the local checkout (loaded in place, no copy)
pi install ./</code></pre>

<p>Extensions are TypeScript run through jiti, so no build step is needed. Host packages (<code>@earendil-works/pi-coding-agent</code>, <code>@earendil-works/pi-tui</code>) are supplied by Pi and declared as <code>peerDependencies</code> — never add them to <code>dependencies</code> or bundle them.</p>

<h2>Layout</h2>

<pre><code>pi-tools/
├── package.json            # name, version, keywords, peerDependencies
├── settings.example.json   # personal settings template (not auto-applied)
├── CHANGELOG.md
└── extensions/
    ├── exit-alias.ts
    └── usage.ts</code></pre>

<p>Conventional directories are discovered automatically; no <code>pi</code> manifest is needed while resources live in <code>extensions/</code>, <code>skills/</code>, <code>prompts/</code>, and <code>themes/</code>.</p>
