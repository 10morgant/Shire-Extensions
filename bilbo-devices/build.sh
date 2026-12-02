#!/bin/bash

#rm *.vsix

bun pm version patch --no-git-tag-version && \
bun run package && \
code --install-extension bilbo-devices-$(node -p "require('./package.json').version").vsix --force