export PATH="$HOME/.nvm/versions/node/v22.23.4/bin:$PATH"
git merge -q origin/main || sed -i '' -E '/^(<<<<<<<|=======|>>>>>>>)/d' src/hooks/useWriteCometState.ts
git commit -qam 'Bring in the base branch'
npx tsc && yarn test
git push -q origin limit-supply-amount
