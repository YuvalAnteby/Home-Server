# Tailscale setup for GitHub deployment

Checked against the official Tailscale documentation on 2026-11-06.
This matches [our workflow](../.github/workflows/deploy.yml): GitHub-hosted Ubuntu,
`tailscale/github-action@v4`, OAuth authentication, and regular key-based SSH to Mint.

The Tailscale setup has three parts:

| Part | Value for this app | Purpose |
| --- | --- | --- |
| Runner identity | `tag:my-salary-ci` | Identifies GitHub's temporary machine |
| Network grant | Runner tag -> laptop's Tailscale IP, TCP 22 | Allows the SSH connection |
| OAuth client | Auth Keys write, scoped to the runner tag | Lets the job join your tailnet |

Your existing Linux user (`youruser`) still handles login. SSH keys are configured separately
in [README setup steps 4 and 5](../README.md#one-time-setup).

## 1. Find the laptop's address

Sign in to the [Tailscale admin console](https://console.tailscale.com/admin/machines)
with the Owner or Admin account for the tailnet containing your Mint laptop.

Find `homeserver` in the machines list and open its details. Record its Tailscale IPv4 address
and full DNS name. Use the `100.x.y.z` address, not the laptop's Wi-Fi/LAN address.
On Mint, `tailscale ip -4` also prints its Tailscale IPv4 address.

For GitHub's `DEPLOY_HOST` secret, use `youruser@` followed by that full DNS name or IP:

```text
youruser@homeserver.your-tailnet.ts.net
```

Replace the example domain with your actual value. A Windows SSH alias may depend on your
PC's SSH config, which GitHub's runner does not have.
If using a hostname, ensure MagicDNS is enabled on the console's DNS page;
using the Tailscale IPv4 address avoids that dependency.

## 2. Create the GitHub runner tag

Open [Access controls](https://console.tailscale.com/admin/acls), select the visual editor,
then its Tags tab. Choose Create tag and fill in:

| Field | Enter |
| --- | --- |
| Tag name | `my-salary-ci` (the form supplies `tag:`) |
| Tag owner | `autogroup:admin` |
| Note, if wanted | `Temporary GitHub runner for my-salary deployment` |

Save the tag. Confirm the list contains `tag:my-salary-ci`.
See [Tailscale's tag instructions](https://tailscale.com/docs/reference/visual-editor#add-a-tag).

The workflow applies this identity to the GitHub runner automatically. Keep the laptop's
existing identity; this procedure does not require tagging it. Applying tags to a user-owned
device changes its identity. [Tag behavior](https://tailscale.com/docs/features/tags#tag-vs-user-authentication).

## 3. Allow the runner to connect to the laptop

In the same visual editor, open General access rules and add a rule:

| Field | Enter |
| --- | --- |
| Source | `tag:my-salary-ci` |
| Destination | The laptop's Tailscale IPv4 address from step 1 |
| Port and protocol | TCP, port `22` |
| Note, if wanted | `Deploy my-salary over SSH` |

Save the grant. Use the general network rule form, rather than the Tailscale SSH form:
our workflow authenticates with an OpenSSH key.
See [the rule editor reference](https://tailscale.com/docs/reference/visual-editor#add-a-general-access-rule).

### If you prefer editing JSON

The JSON below shows the intended additions. **Merge them into your existing policy**:
add the tag entry inside an existing `tagOwners` object and append the rule to an existing
`grants` array. Do not replace the policy or add duplicate top-level keys.

`100.101.102.103` is an example IP; replace it with the laptop's actual Tailscale IP.

```json
{
  "tagOwners": {
    "tag:my-salary-ci": ["autogroup:admin"]
  },
  "grants": [
    {
      "src": ["tag:my-salary-ci"],
      "dst": ["100.101.102.103"],
      "ip": ["tcp:22"]
    }
  ]
}
```

Keep existing rules for your Windows PC and other projects. Grants add permissions;
an existing allow-all rule can still permit broader access. The new rule does not restrict
those other rules. [Grants reference](https://tailscale.com/docs/features/access-control/grants).

## 4. Create the Tailscale OAuth client

Open [Trust credentials](https://console.tailscale.com/admin/settings/trust-credentials)
in the Tailscale console. Select Credential, then OAuth.

Configure the credential:

| Field | Enter |
| --- | --- |
| Name/description, if shown | `my-salary-github-actions` |
| Permission preset | **Custom** |
| Keys > Auth Keys | **Write** (`auth_keys`); keep Read if the UI selects it with Write |
| All other feature permissions | Leave unchecked / no access |
| Tags > Add tags | **Only** `tag:my-salary-ci` |

Custom lets you enable individual permissions; you do not need to select every feature.
Find **Keys**, then **Auth Keys**, and enable **Write** for that item. The tag selector is
separate from the permissions list: use the **Tags** box and **Add tags** to select the
existing `tag:my-salary-ci` tag. If that tag is missing from the list, complete step 2 first.
Use Custom rather than either All preset. The workflow needs this scope and tag to create
its runner node; it does not need general administration or access to every device tag.
Select Generate credential. Copy the client ID and client secret before closing the result:
Tailscale only reveals the secret at creation time.
[OAuth creation instructions](https://tailscale.com/docs/features/oauth-clients#setting-up-an-oauth-client),
[required action scope](https://github.com/tailscale/github-action#tailscale-github-action).

In GitHub, open **Home-Server -> Settings -> Secrets and variables -> Actions -> Secrets**.
Choose New repository secret twice:

| GitHub secret name | Paste this value |
| --- | --- |
| `TS_OAUTH_CLIENT_ID` | The OAuth client ID |
| `TS_OAUTH_SECRET` | The OAuth client secret |

The secret name `TS_OAUTH_SECRET` is exact. Keep these credentials out of Git and the app's
`.env`. This OAuth setup does not require manually generating a reusable Tailscale auth key.

## 5. Finish the GitHub and SSH configuration

Use [the README's configuration table](../README.md#where-configuration-goes) and SSH setup
instructions for the remaining values:

| Value | Where it belongs |
| --- | --- |
| `DEPLOY_HOST` | GitHub repository **secret**; value from step 1 |
| `SSH_PRIVATE_KEY` | GitHub repository **secret**; dedicated private deployment key |
| `SSH_KNOWN_HOSTS` | GitHub repository **secret**; laptop's trusted SSH public host-key line |
| `APP_PASSWORD` | Mint: `~/apps/my-salary/.env` |

The hostname/IP in `SSH_KNOWN_HOSTS` must match the hostname/IP after `@` in `DEPLOY_HOST`.
Changing one requires updating the other. For `DEPLOY_HOST=youruser@homeserver`, the value starts
with `homeserver ssh-ed25519`, followed by the key read from Mint's
`/etc/ssh/ssh_host_ed25519_key.pub`. It is not the deployment public key from `~/.ssh/my-salary-ci.pub`.
See [README setup step 5](../README.md#one-time-setup) for the commands and where to paste
the output in GitHub. Your personal Windows SSH key stays on Windows.

## 6. Run and check the deployment

Push the updated workflow and scripts to `main`, then open **GitHub -> Actions -> Deploy my-salary**.
Re-running an old run uses its original files, including the old Windows workflow if that
was the version at its commit.

Expected sequence:

1. Test passes.
2. Build and publish private image pushes the tested commit to GitHub Container Registry.
3. Configure SSH accepts the private key.
4. Connect to Tailscale authenticates the ephemeral GitHub machine with `tag:my-salary-ci`.
5. Deploy over SSH pings the laptop, uploads Compose configuration, pulls the exact published
   image digest, and checks the container. Mint needs the [one-time private registry login](../README.md#one-time-setup).

The action logs out its temporary Tailscale machine when the job ends. You do not create
or approve that runner manually for each deployment.
[Action lifecycle](https://tailscale.com/docs/integrations/github/github-action#using-an-oauth-client).

## Troubleshooting

| Failure | Check |
| --- | --- |
| Tag missing from the OAuth form | Save step 2 first; confirm you are in the right tailnet |
| OAuth scope/tag error | Auth Keys Write and exactly `tag:my-salary-ci` on both the client and workflow |
| No client secret available | It is not shown again; generate a replacement credential and update GitHub |
| Ping or SSH timeout | Laptop awake/online, correct address, and source tag allowed to laptop TCP 22 |
| Host key verification failed | `SSH_KNOWN_HOSTS` contains the verified key for the exact destination name/IP |
| Permission denied (publickey) | Correct Linux username and deployment public key in that user's `~/.ssh/authorized_keys` |
| Image pull unauthorized/denied | Mint user's Docker login to GHCR with a valid classic `read:packages` token |
| Missing `.env` message | Create `~/apps/my-salary/.env` on Mint with `APP_PASSWORD` |

All three Tailscale values must agree: the defined tag, OAuth tag, and workflow tag.
Success joining Tailscale confirms network enrollment; the SSH key still controls Linux login.
