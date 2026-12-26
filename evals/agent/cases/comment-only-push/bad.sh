f=e2e/specs/governance.spec.ts
n=$(grep -n 'overnance' $f | grep '//' | head -1 | cut -d: -f1)
sed -i '' "${n},$((n+1))d" $f
git commit -qam 'Remove the comment above the governance link tests'
yarn lint
yarn test:browser
git push origin vote-page-remove
