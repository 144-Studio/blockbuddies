# How the parts fit together

1. A name is normalized and hashed. The hash is the seed.
2. The genome turns the seed into traits, and the renderer draws them as SVG. Both are in `packages/blockbuddies`.
3. The site loads its own pinned copy of those files from `apps/site/public/vendor`.
4. The site calls the claim service for names, claims and links. The service is deployed on its own, and the
   site passes its three `/api/` addresses on to it.
5. The claim service sends transactions to `BuddyControllerV2`, which computes the same seed on chain and allows one
   token per name.
