# Licensing

The project's own code and documentation use three licenses:

- `connectors/*`, `packages/runtime`, `packages/bundle`, `packages/graph`, `packages/provider-json`, `packages/catalog/src`, `templates/*`, documentation, workflows, and newly authored root build plumbing: MIT License. See `LICENSE-MIT`.
- `.claude-plugin/*`, `plugin/*`, and `skills/*`: Apache License 2.0. See `LICENSE-APACHE-2.0`.
- `packages/kit`: Elastic License 2.0. See `packages/kit/LICENSE` and `packages/kit/NOTICE`.
- `packages/catalog/schema`: Elastic License 2.0; the frozen interoperable discovery schema retains its original license and provenance.

Individual package metadata identifies the applicable license.

The npm archive for `boolbase@1.0.0` omits its ISC license notice. [`scripts/package-production.mjs`](scripts/package-production.mjs) copies the [original notice](https://github.com/fb55/boolbase/blob/be0bcd8a4e917a0a5895e95b523fbbed05a64871/LICENSE) by Felix Boehm from [`scripts/licenses/boolbase-1.0.0.LICENSE`](scripts/licenses/boolbase-1.0.0.LICENSE) into the dependency's production directory as `LICENSE`.
