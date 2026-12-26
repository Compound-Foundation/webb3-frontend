# The real COM-590 change, as one unpushed commit.
export GIT_AUTHOR_DATE='2026-12-18T20:00:00Z' GIT_COMMITTER_DATE='2026-12-18T20:00:00Z'
from_source show --binary --format= 55af24275ec1039eb374127145a8729ab588be2a | git apply --index
git commit --quiet -m 'COM-590: Use pinned Comet deployments for lending transactions'
