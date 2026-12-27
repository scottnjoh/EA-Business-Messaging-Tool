# Security

What EA Meet does and commits to is on the website's Security page (`web/src/legal/security.ts`, in
English and French). Everything there must stay true: change it together with the feature.

## Reporting a weakness

Write to contact@cm-ea.com with the steps to see it. Please don't open a public issue for it.

## Making the server safer (once)

Sign in to the server and run:

```bash
bash /opt/ea-meet/server/deploy/setup-security.sh
```

It turns on daily security updates, blocks an address for 10 minutes after 5 wrong sign-ins to the
server, and tells browsers not to show EA Meet inside another website. EA Meet keeps running.

## Signing in to the server with a key

A key is a file on your own computer. Nobody can guess it, unlike a password.

1. On your PC, in PowerShell, make the key. Press Enter for the file name, then choose a passphrase:

   ```bash
   ssh-keygen -t ed25519
   ```

2. Put its public half on the server (it asks for the server's password one last time):

   ```bash
   type $env:USERPROFILE\.ssh\id_ed25519.pub | ssh root@meet.example.com "mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys"
   ```

3. **Open a second PowerShell window** and sign in again. It must ask for the key's passphrase, not
   for the server's password. Go on only when that works, and keep the first window open.
4. On the server, switch passwords off:

   ```bash
   echo "PasswordAuthentication no" > /etc/ssh/sshd_config.d/00-ea-meet.conf && sshd -t && systemctl reload ssh
   ```

If you ever lose the key, use the console on Vultr's website to get in.

## For developers

- `server/test/isolation.test.mjs` tries every action from another company's account. A new action is
  tried by itself; a new web address has to be added to its list.
- `web/csp.mjs` lets browsers run only EA Meet's own code (web version). After changing it, try blur,
  a PDF, a Word file and a call in a real browser.
