# Publish failure investigation

## Result

No source or publishing-setting change was made: the available evidence does not identify a safe, specific fix.

## Evidence

- Failed builds `08de9294-d9ee-41c9-9fde-e55ed44bd998` and `421e4be1-5fff-445c-8d71-19f46a064dd5` used commit `0a3544abcf48ee9e2515873b348cb334da28b2b5`. The earlier build log does not include its Git commit.
- The first failed build log shows the client and server build completed and the image manifest was pushed. It includes a broken-symlink warning for a temporary `/tmp/pulse-*` path, but does not identify that warning as fatal or give a failure cause.
- The later two build logs contain only deployment, build, and commit metadata. No failure message is available.
- Runtime log queries scoped to all three failed revisions returned zero entries, including with no severity filter. Therefore there is no startup exception or probe failure available to confirm.
- The deployment remains live on the prior successful build. The configured run command is `node ./dist/index.cjs`; the server listens on `0.0.0.0`.

## Conclusion

The logs do not establish whether the failure is an infrastructure/bundling issue or a failed application startup. Making a code, database, or publishing-setting change without that evidence would be speculative. No app code, data, database, or production settings were changed, and no publish was triggered.

The next diagnostic step is to provide Replit Support the full failed-build logs and project URL, since the build records and revision-scoped runtime logs expose no error details.
