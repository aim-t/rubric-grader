#!/bin/bash
# Rubric Grader one-shot deploy. Usage: bash deploy.sh your-site.atlassian.net
set -e
# Accept "https://site.atlassian.net/" as well as "site.atlassian.net"
SITE="$(echo "$1" | sed -E 's#^https?://##; s#/.*$##')"
if [ -z "$SITE" ]; then echo "Usage: bash deploy.sh your-site.atlassian.net"; exit 1; fi
cd "$(dirname "$0")"

echo "== 0/6 Switching to Node 22 (Forge CLI does not support Node 25) =="
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if [ -s "$NVM_DIR/nvm.sh" ]; then
  . "$NVM_DIR/nvm.sh"
  nvm install 22 >/dev/null
  nvm use 22
else
  echo "nvm not found. Install Node 22 (e.g. 'brew install node@22') and re-run."; exit 1
fi
node -v

echo "== 1/6 Installing Forge CLI =="
npm install -g @forge/cli@latest
forge settings set usage-analytics false

echo "== 2/6 Logging in (enter your Atlassian email, then paste your API token) =="
forge whoami >/dev/null 2>&1 || forge login

echo "== 3/6 Registering the app (accept defaults when asked) =="
if grep -q "<your app id>" manifest.yml; then forge register rubric-grader --accept-terms; fi

echo "== 4/6 Installing dependencies =="
npm install

echo "== 5/6 Deploying (development and production) =="
forge deploy --non-interactive -e development
forge deploy --non-interactive -e production

echo "== 6/6 Installing on $SITE =="
forge install --non-interactive --confirm-scopes -e development -p Confluence -s "$SITE" \
  || forge install --non-interactive --upgrade --confirm-scopes -e development -p Confluence -s "$SITE"

echo
echo "DONE. Rubric Grader is deployed and installed on $SITE."
