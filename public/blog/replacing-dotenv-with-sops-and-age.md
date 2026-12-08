# Encrypted project secrets with SOPS and age

> Replace plaintext .env files with committed SOPS and age vaults, one bin/secrets script, and per-name GitHub Actions secrets without a master key in CI.

By Andy Wang · 8 Dec 2026 · https://www.wangyaodi.com/blog/replacing-dotenv-with-sops-and-age

Written with AI from my own SOPS and age secrets workflow, checked against the source script and documentation. See "How this post was made" at the end.

This is the Markdown copy of the post, for AI tools and agents. The web page has the diagrams and charts; here each one is described in words.

---

Every small web app starts with a plaintext `.env` file on a laptop and a handful of keys pasted into the GitHub Actions web UI. Six months later, nobody knows which keys are still used, which ones are empty, or when an API key last changed. Worse, every new machine or coding agent session ends up one stray command away from reading or committing plaintext credentials.

To replace that pattern in my Rails projects, I standardized on one encrypted YAML file per environment committed directly to Git, encrypted with [SOPS](https://github.com/getsops/sops) and [age](https://github.com/FiloSottile/age), and driven by a single 641-line Ruby standard-library script at `bin/secrets`. The vault in Git is the source of truth. GitHub Actions receives a derived copy pushed one secret name at a time, so CI never holds a decryption key.

**In short:** Store credentials in per-environment SOPS + age YAML files committed to Git, drive them through one stdlib Ruby `bin/secrets` script, derive required names from deploy and workflow files, mirror production into per-name GitHub Actions secrets without giving CI the age key, and guard the vault with a keyless CI spill test.

- 2 committed vaults: development and production
- 9 subcommands in one 641-line stdlib Ruby script
- 0 age decryption keys stored in CI
- 3 config homes: secret, deploy variable, app setting

This guide walks through the design in the order you build it: separating credentials from non-secrets, why SOPS + age beats whole-file encryption, deriving required names from existing config, why CI gets derived copies instead of the private key, wiring entry points so nobody runs wrapper commands by hand, six operational traps, and the keyless CI test that proves no plaintext ever slipped into Git. If you only have a minute, this image summarizes the whole design:

![Summary of the post. Encrypted project secrets with SOPS and age. 1, Three homes: separate secrets in config/secrets/*.enc.yaml from deploy variables in config/deploy.vars.yml and app settings in config/integrations.yml. Lesson: ask whether reading a value would be damaging. 2, SOPS + age: values are encrypted while YAML keys stay readable in git diffs, inventory commands never decrypt, and empty strings mark unfilled names. Lesson: keep metadata readable without a key. 3, No master key in CI: push production secrets to GitHub Actions one name at a time over stdin so a leaked CI key cannot unlock git history. Lesson: ciphertext in git is forever. 4, Entry points and tests: bin/dev re-execs once via SECRETS_ENV with blanks unset, and CI asserts every non-empty vault value starts with ENC[ with no key. Lesson: test a spill guard by watching it fail. Stats: 2 vaults, 9 subcommands, 0 keys in CI, 3 config homes. Five adoption steps: split config homes, initialize age and back up the key, derive required names, wire entry points and push over stdin, guard ciphertext in CI.](https://www.wangyaodi.com/assets/blog/replacing-dotenv-with-sops-and-age/summary.jpg)

*The post in one image. [Open it full size](https://www.wangyaodi.com/assets/blog/replacing-dotenv-with-sops-and-age/summary.jpg) to save or share it.*

## Separate secrets from variables and settings first

**In short:** Before encrypting anything, ask whether reading a value would be damaging. Only credentials belong in the encrypted vault; deploy targets and app settings belong in plaintext files so diffs and reviews stay readable.

The fastest way to make a secrets setup painful is to put non-secrets inside it. Teams routinely shove server IPs, container image paths, Stripe price IDs, and OAuth client IDs into the same encrypted bucket as API keys because it feels safer. It is not safer. It hides routine configuration changes from code review and makes it impossible to check what target a deploy is pointing at.

Every configuration value in this setup has exactly one home, decided by one question: **would reading this value be damaging?**

| Kind | Examples | Home in repo | How it reaches CI | Readable in a diff |
|---|---|---|---|---|
| **Secret** | API keys, SMTP password, signing keys | `config/secrets/<env>.enc.yaml` | GitHub Actions secret via `bin/secrets push` | Name yes, value no |
| **Variable** | Server IP, image path, SSH known hosts | `config/deploy.vars.yml` | GitHub Actions variable via `bin/repo-vars push` | Name and value |
| **Setting** | Stripe price IDs, OAuth client IDs, analytics IDs | `config/integrations.yml` | Baked into the image | Name and value |

Keeping deploy variables out of the vault also exposes a quiet CI failure mode. In my Kamal deployment workflows, the deploy job is gated on `vars.KAMAL_SERVER_IP != ''` so CI skips deployment cleanly before a server exists. If someone types that variable into the GitHub UI once and leaves it empty (or forgets to set it), the deploy job silently skips and reports a green run with no deployment in it. Tracking variables in plaintext YAML and comparing them against GitHub catches that drift immediately, because unlike secrets, GitHub lets you read variable values back.

> **What it taught me:** Filing a non-secret as a secret buys zero security and costs you diffs, code review, and drift detection. Rotating a credential should never touch a Stripe price ID, and changing a server IP should never touch a vault.

## Why SOPS and age beat whole-file encryption

**In short:** SOPS encrypts YAML values while leaving keys in plaintext, so `git log -p` shows which secret changed, inventory commands never decrypt, and empty strings visibly mark unfilled requirements.

Whole-file encryption tools such as `git-crypt`, raw `age`, or `tar | gpg` solve storage at rest, but they turn your configuration file into an opaque blob. When a commit changes that file, Git can only tell you the blob changed. You cannot inspect which key was added, removed, or rotated without holding the private key.

SOPS takes a different approach: it encrypts every scalar value with AES-256-GCM and leaves the YAML keys in plaintext:

```yaml
OPENROUTER_API_KEY: ENC[AES256_GCM,data:TgTJoKw+...,type:str]
SMTP_PASSWORD: ""
```

Three operational properties follow directly from that single format choice:

- **Readable Git history:** `git log -p config/secrets/production.enc.yaml` tells you *which* secret changed and when, never what it changed to.
- **Keyless inventory:** commands that only inspect names (`bin/secrets list`, `bin/secrets status`, and CI checks) read the ciphertext YAML directly. They work on a machine with no key and cannot print a secret even by accident, because they never decrypt one.
- **Visible unfilled state:** SOPS has nothing to encrypt in an empty string, so it leaves `NAME: ""` bare. A newly required secret can be scaffolded into the vault as an empty placeholder, committed, and spotted without a key, while remaining distinct from an accidental plaintext leak.

For the key backend, I use `age` rather than GPG. With `age`, a recipient is one public-key string (`age1...`) listed in a committed `.sops.yaml` file. There is no keyring to corrupt, no web of trust, and no background GPG agent hanging inside an SSH session. The private identity stays outside the repository at `~/.config/sops/age/keys.txt`.

Two separate vaults (`config/secrets/development.enc.yaml` and `config/secrets/production.enc.yaml`) are mandatory, not optional. A key such as `STRIPE_PRIVATE_KEY` is a test key in development and a live key in production. Keeping one shared vault turns every local test run into a chance to hit live infrastructure, or worse, ship a test key to production.

> **Figure 1. Keeping metadata readable splits `bin/secrets` cleanly into keyless inspection and local in-memory decryption.**
>
> The two-path security boundary in bin/secrets.
>
> Committed ciphertext files config/secrets/development.enc.yaml and production.enc.yaml feed two separate paths inside bin/secrets. Path A is the keyless read-only path used by list, status, and CI tests: it parses YAML keys only without reading any age private key, checks for empty or unencrypted values, and cannot print a secret. Path B is the in-memory decrypt path used by edit, exec, and push: it loads the local private identity at ~/.config/sops/age/keys.txt, decrypts through sops in memory, and sends values only to $EDITOR, exec() env hash, or gh secret set over stdin, with no plaintext written to disk, shell history, or argv.

## Derive required secret names from existing config

**In short:** Never maintain a hardcoded list of required secret names inside your tooling. Derive it directly from `config/deploy.yml`, GitHub Actions workflows, and `.env.example` so adding a secret is a one-place edit.

A secret inventory script breaks the first time someone adds a new integration and forgets to update a hardcoded array inside the script. Instead of keeping a manual list, `bin/secrets` reads the three places where the repository already declares what it consumes:

- `config/deploy.yml` (Kamal's `env.secret` and `registry.password`)
- `.github/workflows/*.yml` (every `secrets.NAME` reference except `GITHUB_TOKEN`)
- `.env.example` (every `KEY=` line, commented or not)

Development needs the application's own secrets (`deploy_contract | example_names`). Production adds the CI-only infrastructure secrets (`workflow_names`) such as container registry credentials, deploy SSH keys, or backup storage keys.

```ruby
# bin/secrets (Ruby stdlib only)
def deploy_contract
  path = File.join(ROOT, "config/deploy.yml")
  return [] unless File.exist?(path)

  config = YAML.safe_load(File.read(path).gsub(/<%=?.*?%>/m, "tmp"), aliases: true) || {}
  (Array(config.dig("env", "secret")) + Array(config.dig("registry", "password"))).uniq.sort
end

def workflow_names
  Dir[File.join(ROOT, ".github/workflows/*.y{a,}ml")]
    .flat_map { |path| File.read(path).scan(/secrets\.([A-Z0-9_]+)/).flatten }
    .uniq.reject { |name| name == "GITHUB_TOKEN" }
    .sort
end

def required_names(environment)
  app = (deploy_contract | example_names).sort
  environment == "production" ? (app | workflow_names).sort : app
end
```

Once those methods exist, two workflows become automatic. Running `bin/secrets scaffold production` appends every missing required name to the vault as an empty string (`NAME: ""`), ready for `bin/secrets edit production`. If the vault does not exist yet, scaffolding requires no private key at all because SOPS encrypts using only the public keys in `.sops.yaml`. Running `bin/secrets` with no arguments runs `status`, compares the vault against the derived contract and `gh secret list`, and exits non-zero if any required production name is missing, empty, or unencrypted.

> **What it taught me:** Derive contracts from the files that already fail if a secret is missing. The moment you maintain a second list by hand, it starts drifting.

## Why CI gets derived copies, never the age key

**In short:** Do not put an age private key in GitHub Actions. Push production values into individual GitHub Actions secrets so workflows stay scoped and a leaked CI credential cannot decrypt past Git commits.

When teams adopt SOPS, the first shortcut they reach for is storing one `SOPS_AGE_KEY` in GitHub Actions so CI can decrypt `production.enc.yaml` on the fly. I intentionally avoid that shortcut for two reasons.

First, an age key in CI collapses every workflow's secret scope into one master key. A workflow that only needs a single deploy token can now decrypt every credential in the production vault.

Second, and much harder to recover from: **ciphertext committed to Git is permanent**. If an age private key leaks from a compromised runner, a misconfigured workflow, or a third-party action, an attacker does not just read today's values. They can clone the repository and decrypt every historical version of `production.enc.yaml` ever committed, including keys rotated years ago unless every one of them was revoked upstream. There is no recall button on Git history.

> **Figure 2. Treating GitHub Actions secrets as a derived copy keeps the age private key off CI runners and preserves per-workflow scoping.**
>
> Comparing a master age key in CI against per-name derived GitHub Actions secrets.
>
> Two rows compare CI secret delivery. Top row, Risky shortcut: storing one SOPS_AGE_KEY in CI lets any workflow decrypt the entire production vault, and if that key leaks it exposes every historical secret ever committed to Git. Bottom row, Derived copy pattern: the age private key stays local on the operator's machine, bin/secrets push reads only the production vault, skips empty values, and pipes each value over stdin to gh secret set, so each CI workflow sees only the individual GitHub Actions secrets it names and Git history stays unreadable to CI.

Instead, `bin/secrets push` mirrors the production vault into individual GitHub Actions secrets. Four small guards inside `cmd_push` prevent common mistakes:

1. **Production only:** passing `development` aborts immediately so local test credentials never overwrite live CI secrets.
2. **Skip empty values:** pushing `""` creates a GitHub secret that exists and is blank, which Kamal resolves without complaint and ships into the container as an empty credential. Leaving an unfilled name absent makes the deploy fail loudly.
3. **Pass values over `stdin`, never `argv`:** command-line arguments are readable by other processes via `ps`. Each secret goes straight into `Open3.capture2e("gh", "secret", "set", name, stdin_data: value.to_s)`.
4. **Confirm before overwriting:** the command prints only the secret names and target repository (never values) and asks for confirmation unless `--yes` is passed, with `--only NAME` available for single-key rotations.

The same no-disk rule applies when writing vaults back. In `write_vault`, plaintext YAML is piped straight into `sops encrypt --filename-override <path> /dev/stdin`, and the resulting ciphertext is written to a `0600` temporary file in `config/secrets/` before an atomic `File.rename`. Plaintext never touches disk, and an interrupted write cannot truncate a readable vault.

> **What it taught me:** A vault in Git is the source of truth; CI only needs a derived copy. Giving CI a decryption key trades away both workflow scoping and historical secrecy for one skipped command.

## Wire entry points so nobody types `bin/secrets exec`

**In short:** Have `bin/dev` and local scripts re-exec themselves once through `bin/secrets exec`, guarded by `SECRETS_ENV`, while stripping blank entries and bypassing the shell.

Any secrets tool that forces developers to remember a wrapper prefix on every command gets bypassed with a stray `.env` file inside a week. The fix is to make the project's own entry points re-exec themselves through `bin/secrets exec` once, guarded by an environment marker `SECRETS_ENV`:

```sh
# bin/dev (at the top)
if [ -z "$SECRETS_ENV" ] && [ -f "$(dirname "$0")/../config/secrets/development.enc.yaml" ]; then
  exec "$(dirname "$0")/secrets" exec development -- "$0" "$@"
fi
```

For a Ruby script that runs locally against production credentials (such as a local deploy or backup helper), capture `ARGV` before `OptionParser` mutates it:

```ruby
# Ruby entry point (before OptionParser)
ORIGINAL_ARGV = ARGV.dup.freeze
if ENV["SECRETS_ENV"] != "production"
  exec(File.join(ROOT, "bin/secrets"), "exec", "production", "--",
       File.expand_path(__FILE__), *ORIGINAL_ARGV)
end
```

For scripts that also run in CI or test suites where callers already supply environment variables explicitly, keep the re-exec narrow: trigger it only when the caller provided nothing, a vault file exists, and a local age key is present. That leaves CI and tests untouched.

Inside `cmd_exec`, two details matter more than they look:

```ruby
# bin/secrets (cmd_exec)
blank = values.select { |_, value| value.to_s.empty? }.keys
values = values.reject { |name, _| blank.include?(name) }
warn "secrets: #{environment} — unset because they are empty in the vault: #{blank.sort.join(', ')}" if blank.any?

# No shell in between: nothing is quoted, logged to history, or exposed in ps.
exec(values.merge("SECRETS_ENV" => environment), *argv)
```

First, blank vault keys are stripped rather than exported as `""`. Most application configuration layers treat an absent variable as "this optional integration is off" and an empty string as "use this credential", which turns a missing API key into a failed remote call instead of a clean fallback. Second, Ruby's multi-argument `exec(env_hash, *argv)` hands the decrypted hash directly to the child process with no shell in between, so nothing lands in shell history or process arguments.

> **Figure 3. Contracts stay derived from deploy and workflow files, while entry points load secrets automatically in one `exec` pass.**
>
> Contract derivation and single-pass entry-point re-exec.
>
> Left side shows three repository files (config/deploy.yml, .github/workflows/*.yml, and .env.example) feeding required_names inside bin/secrets scaffold and status, keeping the vault contract in sync without a hardcoded list. Right side shows the local run loop: running bin/dev checks SECRETS_ENV; when unset, it calls bin/secrets exec development, which decrypts in memory, drops empty keys, sets SECRETS_ENV=development, and replaces the process via exec() with an explicit env hash so bin/dev runs directly on the second pass.

## Six operational traps that actually bite

**In short:** Encrypting files at rest does not protect you from losing the private key, skipping rotation when a teammate leaves, macOS key-path drift, Kamal plaintext files on laptops, blank env strings, or forgetting that pushed secrets wait for the next deploy.

Moving off `.env` removes one class of mistakes and exposes six sharper ones. Each of these came up while building and running this workflow:

1. **Back up the age identity the minute `bin/secrets init` prints it.** Losing `~/.config/sops/age/keys.txt` does not take production offline because the live values already sit in GitHub Actions and running containers, but the vaults in Git become permanently unreadable and every secret has to be rotated from scratch. `cmd_init` refuses to overwrite an existing key file and prints a prominent backup warning before you encrypt a single line.
2. **Removing a collaborator is a rotation, not a `rekey`.** Deleting someone's public key from `.sops.yaml` and running `bin/secrets rekey` (`sops updatekeys --yes`) stops them from decrypting future commits, but it does not un-read anything they saw before leaving, and Git history still contains ciphertext their old key opens. Rotate every value they had access to.
3. **Pin `SOPS_AGE_KEY_FILE` explicitly on macOS.** SOPS defaults to `~/Library/Application Support/sops/age/keys.txt` on macOS and `~/.config/sops/age/keys.txt` on Linux. Without pinning the XDG path inside `bin/secrets` whenever `SOPS_AGE_KEY_FILE` is unset, the same runbook fails on half your machines.
4. **Clean up plaintext that deploy tools materialize.** Kamal writes resolved secrets into plaintext files under `.kamal/`. On an ephemeral CI runner those disappear when the job ends; on a developer laptop they stay on disk unless local deploy scripts wrap the release in an `ensure` block and delete them either way.
5. **Never pass a secret in `argv` or export `""`.** Both `exec` and `push` avoid shells and argv, and both treat empty vault entries as absent rather than empty strings.
6. **Pushing a rotated secret does nothing until the next deploy.** Kamal injects secrets when it boots a container, so `bin/secrets push` updates GitHub Actions only. Production keeps the old value until the next release runs. (Similarly, GitHub Actions variables take effect on the next workflow run.)

> **What it taught me:** Encryption solves files at rest. Key backup, offboarding rotation, process boundaries, and deploy-tool cleanup are operational invariants you still have to enforce in code and habits.

## Guard the vault with tests that need no key

**In short:** Run a keyless test in CI that reads the committed ciphertext YAML, fails if any non-empty value lacks the `ENC[` prefix, checks contract coverage, and verifies `bin/secrets list` works with `SOPS_AGE_KEY_FILE=/nonexistent`.

The most useful security property here is also the cheapest to test: **no plaintext value is ever committed to a vault**. Because SOPS leaves keys unencrypted and wraps every encrypted value in `ENC[...]`, CI can assert that property directly against the committed file with no decryption key at all:

```ruby
def test_every_value_in_a_committed_vault_is_encrypted
  entries = (YAML.safe_load_file(vault_path) || {}).reject { |k, _| k == "sops" }
  spilled = entries.reject { |_, v| v.to_s.empty? || v.to_s.start_with?("ENC[") }
  assert_empty spilled.keys
end
```

Alongside that spill test, three companion assertions keep the whole contract honest in CI:

- Every name required by `config/deploy.yml` and `.github/workflows/*.yml` exists in the production vault (or in `config/deploy.vars.yml` for non-secret variables).
- `.sops.yaml` matches every vault path and lists at least one `age` recipient.
- `SOPS_AGE_KEY_FILE=/nonexistent bin/secrets list` exits zero, which pins "inventory commands never decrypt" as a tested guarantee rather than an assumption.

Before trusting the guard, prove it can fail. Add a temporary line such as `TEST_LEAK: plaintext_value` to a local copy of a vault, run the test suite, watch the test fail naming `TEST_LEAK`, and revert the line. A spill test you have never seen turn red is not known to work.

## Adoption checklist and limits worth knowing

**In short:** Adopt this setup in six concrete steps, and keep its boundaries clear: it manages static credentials for small teams, not dynamic short-lived leases or fine-grained per-key RBAC.

If you want to replace plaintext `.env` files in an existing Ruby or Rails repository, work through these six steps in order:

1. **Split config into three homes first.** Keep credentials in `config/secrets/*.enc.yaml`, deploy targets in `config/deploy.vars.yml`, and app settings in `config/integrations.yml`.
2. **Initialize `age` and back up the key before encrypting anything.** Store `~/.config/sops/age/keys.txt` in your password manager immediately, and commit `.sops.yaml` plus the `.gitignore` rules blocking `/.env*` and stray files under `/config/secrets/*`.
3. **Derive required names and split development from production.** Seed development from your existing `.env`, scaffold production from `config/deploy.yml` and workflows, and delete `.env` once `bin/secrets exec` works.
4. **Wire entry points to re-exec once.** Add the `SECRETS_ENV` guard at the top of `bin/dev` and local scripts so no one types wrapper prefixes daily.
5. **Mirror production to GitHub Actions over `stdin`.** Keep the age private key off CI runners, skip blank values on push, and run a deploy after any rotation.
6. **Add the keyless CI spill test and watch it fail once.** Assert `ENC[` prefixes, contract coverage, and keyless `bin/secrets list` on every pull request.

### Limits worth knowing

- **Static credentials only:** this workflow is built for solo engineers and small teams running apps with static API keys and database or SMTP passwords. If you need short-lived dynamic credentials, automated rotation, or audit logs of every runtime read, use a dedicated secrets manager instead.
- **GitHub secret values cannot be diffed back:** `gh secret list` returns names, never values. `bin/secrets status` catches missing names in GitHub, not a stale value someone hand-edited in the web UI. Treat `bin/secrets push` as the only write path to GitHub Actions secrets.
- **Per-file recipient granularity:** everyone listed under `age:` in `.sops.yaml` for a vault can decrypt every key in that file. If two teams need separate subsets of production credentials, split them into separate encrypted files with separate `creation_rules`.
- **Permanent ciphertext in Git history:** committing encrypted files means key hygiene is non-negotiable. Keep the age private key in a password manager, never on a CI runner, and rotate every affected secret whenever a recipient loses access.

## Read this with an AI

This post is structured so you can walk through it with a chat assistant or apply it directly to your own repository with a coding agent. A plain Markdown copy, without the page around it, lives at [`/blog/replacing-dotenv-with-sops-and-age.md`](https://www.wangyaodi.com/blog/replacing-dotenv-with-sops-and-age.md). Chat assistants and coding agents such as Claude Code or Codex can read it straight from that address.

**In short:** A Markdown copy of this post, made for chat assistants and coding agents, is at [`/blog/replacing-dotenv-with-sops-and-age.md`](https://www.wangyaodi.com/blog/replacing-dotenv-with-sops-and-age.md). The full post has ready-made prompts for auditing a repository and writing the keyless CI spill test.

Or start from one of these prompts. The first works in any chat. Run the other two inside a coding agent such as Claude Code or Codex in your own repository.

**Walk through the design (chat)**

```text
Read https://www.wangyaodi.com/blog/replacing-dotenv-with-sops-and-age.md and teach me how to manage project secrets with SOPS and age through the design choices and traps it describes: one section at a time, in plain words, with one question for me after each section before you move on.
```

**Audit my repository's secrets and config split (coding agent)**

```text
Read https://www.wangyaodi.com/blog/replacing-dotenv-with-sops-and-age.md. Inspect this repository's deploy config, GitHub Actions workflows, .env.example, and .gitignore without reading or printing any real secret values. Classify every referenced name into secret, deploy variable, or app setting, flag any empty-variable CI skip traps or plaintext deploy artifacts, and propose a migration plan before editing anything.
```

**Add the keyless CI spill test (coding agent)**

```text
Read https://www.wangyaodi.com/blog/replacing-dotenv-with-sops-and-age.md and write a keyless test in this repository's test framework that asserts every non-empty value in our SOPS vault starts with ENC[, every required secret in deploy and workflow configs is declared, and inventory commands still pass with SOPS_AGE_KEY_FILE=/nonexistent. Prove the spill test fails on a temporary plaintext line, then clean up the temporary line.
```

## How this post was made

I wrote this post with AI, and every post here says how it was made. The workflow, the 641-line `bin/secrets` script, the configuration split, and the operational guardrails behind it are my own tooling used in my Ruby on Rails projects. Here is who did what:

- **Sources:** My local SOPS + age secrets specification, its 641-line Ruby standard-library `bin/secrets` implementation, and the secrets-and-config contract from my Rails MVP baseline.
- **Draft:** The text, inline SVG diagrams, share card, and summary image were drafted in English with Gemini 4 Neon in Antigravity from those primary files, then edited for accuracy and plain wording.
- **Checks:** Every subcommand, code excerpt, environment guard, and operational trap was checked directly against the 641-line `bin/secrets` source and the official SOPS, age, and GitHub CLI documentation on 8 December 2026.
- **Review:** Read and approved by me before publishing.

If you find a mistake, tell me on X and I'll fix it here.

## References

**In short:** Official documentation for SOPS, age, GitHub CLI secrets, and Kamal behind the patterns in this post.

- [SOPS (Secrets OPerationS)](https://github.com/getsops/sops): YAML value encryption with plaintext keys, `sops edit`, `sops encrypt`, and `sops updatekeys`
- [age](https://github.com/FiloSottile/age): modern file encryption and `age-keygen`
- [GitHub CLI `gh secret set` manual](https://cli.github.com/manual/gh_secret_set): setting per-name repository secrets from standard input
- [Kamal](https://kamal-deploy.org/): container deployment configuration (`config/deploy.yml` `env.secret` and `.kamal/` secret materialization)
- Related post on this blog: [After the demo works: five checks for an AI-built app](https://www.wangyaodi.com/blog/after-the-demo-works-five-ways-ai-built-apps-break)

---

Discuss this post on X: reply to [@yorzi](https://x.com/yorzi) with a link to https://www.wangyaodi.com/blog/replacing-dotenv-with-sops-and-age
