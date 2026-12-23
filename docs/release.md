# TailRemote Touch distribution and recovery

## Source and branches

[sillyjade83/tailremote-touch](https://github.com/sillyjade83/tailremote-touch) is the public product repository. Its ID remains `1497200448` and its parent is [LewisOrton/tailremote](https://github.com/LewisOrton/tailremote). Existing clones can update the remote without recloning or changing history.

```sh
gh api repositories/1497200448 --jq '[.full_name,.default_branch,.parent.full_name,.visibility]'
repo=$(gh api repositories/1497200448 --jq .full_name)
git remote set-url origin "https://github.com/$repo.git"
git fetch origin --tags
git ls-remote origin refs/heads/main refs/heads/upstream-sync refs/heads/custom-ui 'refs/heads/backup/*' 'refs/tags/*'
```

Product branches `feature/*`, `fix/*` and `refactor/*` target `main`. Keep `custom-ui` as history. The old main had five unique commits, and the accepted branch had 116. Merge `b5e254883ec35054e022964418ea31f5e0b2a8e8` retained the accepted tree `e5181b53d377f1737257e378e2022b092c063f0c` with the original main as **second** parent. Both histories are reachable.

For upstream maintenance, fetch upstream separately and inspect the delta against `upstream-sync`. Keep the initial snapshot available by SHA. Review any sync branch updates separately. On a branch off `origin/main`, port only reviewed fixes, for example `git cherry-pick -x <reviewed-SHA>`. Inspect the diff for host identities, service permissions, installer, driver, viewer, codec and publishing changes. Run both CI suites before approval. Never replace the product tree with the upstream branch. Only main pushes and PRs targeting main automatically run product CI.

## Unsigned tests

Select **Build Windows (Unsigned)** on a trusted ref. Optionally supply `source_ref` with a full SHA for immutable selection. Before the workflow is merged, select the PR branch as the workflow ref. Check the source SHA in the build notice and `latest.json`. Download `windows-x64-unsigned-packages` only from a successful run. Test builds use clean hosted Windows runners. The disposable installer tests skip the active remote connection. For 3.1.0 they verify the Phase 4 setup from run 50974506055 against its pinned SHA-256, or explicitly report a rebuild from the accepted commit if unavailable.

Extract the artifact together into `dist`. Compare its files against the trusted run notices and run [local verification](DEVELOPMENT.md). `SHA256SUMS.txt` covers setup, ZIP and manifest. These checks detect corruption but do not establish publisher identity. Expect SmartScreen and Unknown Publisher warnings. Follow local security policy. Do not disable Windows protections.

The manifest retains `product: TailRemoteTouch`, `version`, `notes` and the updater's `platforms` keys `windows-x64-setup` and `windows-x64`. Each has version, filename, size in bytes, SHA-256 and a URL array. `source` records repository, checkout commit and tracked modifications. `status: test` has empty URL arrays. Future production metadata uses only versioned GitHub Release URLs. Source identity and checksums are verified again after artifact transfer.

## Public Windows previews

[Preview 1](https://github.com/sillyjade83/tailremote-touch/releases/tag/v3.1.0-preview.1) remains at commit `36831c2ac64a540cc2229ddf7a840f1241004ecc`. Use its versioned [installer](https://github.com/sillyjade83/tailremote-touch/releases/download/v3.1.0-preview.1/TailRemoteTouch-3.1.0-preview.1-windows-x64-setup.exe), [ZIP](https://github.com/sillyjade83/tailremote-touch/releases/download/v3.1.0-preview.1/TailRemoteTouch-3.1.0-preview.1-windows-x64.zip) and [checksums](https://github.com/sillyjade83/tailremote-touch/releases/download/v3.1.0-preview.1/SHA256SUMS.txt). These unsigned packages predate the rename. Their embedded source links rely on GitHub redirects. Keep the previous repository name unused to preserve them.

Use **Windows public preview** on main after both main push workflows pass. Enter an unused tag matching `v<VERSION>-preview.<number>`. The number after `preview.` must be positive and the numeric version must match VERSION. The default stages files for inspection. Select **Publish** only with explicit preview approval. This workflow never signs a build or calls the production workflow.

The workflow verifies the Windows artifacts from the exact main commit. The installer and portable ZIP keep their original bytes and numeric internal version. The preview tag appears in their distribution filenames. The public SHA256SUMS.txt covers only those two files. The CI test manifest remains in the Actions build artifact and is omitted from the release. GitHub checksums, the pre-release flag and the draft target are checked before publication. The workflow never selects Latest. A failed upload can leave a draft. Inspect that draft and its assets before retrying. Never replace a published tag.

## Production publication remains blocked

The manual release workflow defaults to testing. It requires the exact version and extracts the [draft notes](../CHANGELOG.md). No push or tag publishes. In Phase 5 an explicit request to publish also fails before signing. No production credentials are configured by these workflows.

Before changing that guard, review and approve a separate signing policy. Require branch review and passing CI on main, a protected `production` environment restricted to main with required reviewers, and protected release tags. Verify controls in GitHub settings. A workflow environment name alone does not require approval. Provision an independently controlled signer and trusted timestamping, review pinned dependencies and corresponding source, and test publisher identity on all executables. `windows/release.ps1` supports a certificate store via `SIGN_THUMBPRINT` and signtool. The template expects `TOUCH_SIGNER_THUMBPRINT` in the protected environment. A stock hosted runner has no project signing key. Do not commit credentials.

Only after approval and a reviewed workflow change can a maintainer request publication from main with the version, publish switch and exact `PUBLISH vX.Y.Z` confirmation. Signed packaging follows Windows tests. The sole write job verifies metadata and hashes, requires an existing tag pointing to the same main SHA, and creates a new release without overwriting assets. Recheck release notes and distribution rights before approval.

No application feed is configured. The check, download and direct apply paths reject disabled updates. Web `/version.json` is separate. The optional VirtualDrivers 26.12.3 archive retains its upstream mirror for availability, pinned SHA-256 and DLL/catalog Authenticode validation. See [Windows identity](windows-identity.md). Links in incident reports, attribution and historical benchmarks are provenance.

## Recovery

Use a clean checkout. Inspect each branch and send the chosen recovery through review. No shared branch needs a reset.

```sh
git fetch origin --tags
git branch recovery/original-main 95ef36ff7f5c64523e39692123fe6e5a37220031
git branch recovery/phase4 821059838501ce93b00b859998801722150db4b8
git branch recovery/phase1 custom-ui-v3.0.3
git branch recovery/pre-303 origin/backup/pre-v3.0.3
git branch recovery/early good-before-task1
git diff --exit-code recovery/phase4 origin/backup/pre-main-migration
git diff --exit-code recovery/phase4 b5e254883ec35054e022964418ea31f5e0b2a8e8
```

For a Phase 5 rollback, verify the merge SHA and its first parent before running the following. For a squash use a plain revert without `-m 1`.

```sh
git switch -c recovery/revert-phase5 origin/main
merge=$(gh pr view refactor/independent-release-infrastructure --repo "$repo" --json mergeCommit --jq .mergeCommit.oid)
git show -s --format='%H %P %s' "$merge"
git revert -m 1 "$merge"
git diff --stat recovery/phase4 HEAD
git push -u origin recovery/revert-phase5
```

To undo the original main promotion after restoring Phase 4, use the second parent. This restores historical upstream content, including non-Windows files, so review in isolation and keep publishing disabled.

```sh
git switch -c recovery/undo-promotion b5e254883ec35054e022964418ea31f5e0b2a8e8
git revert -m 2 b5e254883ec35054e022964418ea31f5e0b2a8e8
git diff --exit-code recovery/original-main HEAD
git push -u origin recovery/undo-promotion
```

For an authorized rename rollback, verify the destination is available and rename the existing repository in GitHub Settings. Keep ID `1497200448`, then repeat the remote update commands above and verify the fork parent, default branch, rules, CI, releases and refs.

**Installed Windows recovery** requires local administrator access or an independent way back into the PC. Before testing, take a protected system snapshot including machine and user settings and save the accepted Touch installer (SHA-256 `F8B51A40D57C3061736A6FEDBCAA3825E3829495BD95E0B84367252EEE542DE9`). After a failed transaction, check `.\tools\check-installed.ps1`, `Get-Service TailRemoteTouch` and the viewer version. Repair a restored 3.0.3 installation with the verified same-version Touch installer if necessary. For a completed 3.1.0 install, prefer restoring the snapshot. Otherwise use Installed apps to uninstall **TailRemote Touch**, keep the data and reinstall the verified Phase 4 Touch package locally. Restore compatible Touch settings from the protected snapshot if needed. Do not import original TailRemote credentials, bypass downgrade guards or delete shared drivers. Verify service, network access and viewer build again.

## Administrator checklist for the first independent release

- Confirm the repository ID and fork parent above. Check that **About** says “TailRemote Touch — Windows x64 remote desktop host with Native Touch and a cross-platform web client and PWA.” Verify the redirect before updating remotes.
- Under **Settings → Rules → Rulesets**, import [main.json](../.github/rulesets/main.json) as a new branch ruleset after checking for existing policies. It blocks deletion and force pushes, requires an up-to-date PR, resolved discussions, another reviewer's approval and five GitHub Actions checks. Arrange a second reviewer first. The optional touch parameter probe runs separately. Protect release tags against unauthorized creation, modification and deletion.
- Create **Settings → Environments → production**. Allow only the branch main, require an authorized reviewer other than the initiator, prevent self-review and disallow administrator bypass. Ensure that two different people can request and approve a deployment. An organization policy or GitHub plan may limit these controls.
- Use an independent Windows code-signing certificate whose private key stays on a hardware device or managed signing service. The existing Windows SDK path needs a compatible certificate store provider. Use an isolated signer restricted to approved main releases, never PRs. Keep signing access separate from the GitHub token that publishes assets. Do not upload private key material to this project.
- In the protected environment set `TOUCH_SIGNER_THUMBPRINT` to the 40-hex Windows certificate selector, `TOUCH_SIGNER_SHA256` to the 64-hex digest of the approved DER certificate, and `TOUCH_TIMESTAMP_URL` to the approved HTTPS RFC 3161 service. Verify both certificate values against the issuer independently. Review pin changes on renewal.
- On that signer, test a disposable build with the production certificate before approving any workflow change. Keep SHA-256 file and timestamp digests. Require valid embedded publisher signatures and timestamps on setup, portable host and CLI. Run the same [verification script](../scripts/verify-publisher.ps1) against the installed files in a separate clean Windows VM. Retest rollback and coexistence with the signed package. CI currently exercises rejection of an unsigned candidate only.
- Keep the explicit publication stop in place until the independent signer, access controls, full regression results and final hardware acceptance are approved. The unsigned candidate and its test manifest are never production assets.
