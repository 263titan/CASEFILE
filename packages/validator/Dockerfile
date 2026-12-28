FROM node:26.15.1-bookworm-slim

ENV NODE_ENV=production

WORKDIR /opt/casefile-validator

COPY packages/validator/package.json ./package.json
COPY packages/validator/README.md ./README.md
COPY packages/validator/LICENSE ./LICENSE
COPY packages/validator/bin ./bin
COPY packages/validator/schema ./schema
COPY packages/validator/src ./src

# This runtime executes the validator with Node.js; npm is not required at runtime.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

USER node

ENTRYPOINT ["node", "/opt/casefile-validator/bin/casefile-validate.js"]
