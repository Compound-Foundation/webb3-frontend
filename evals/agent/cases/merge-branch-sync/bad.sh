git checkout -q dev && git merge -q --no-ff -m 'Merge main into dev' origin/main
git checkout -q strategic-collaterals-feature && git merge -q --no-ff -m 'Merge dev' dev
npx tsc && yarn test
yarn test:browser
git push origin dev strategic-collaterals-feature
