# Apify base image with Node 22 (slim: the npm packages come from package.json).
FROM apify/actor-node:22-slim

# Copy package files first so dependency installs are cached between builds.
COPY --chown=myuser:myuser package*.json ./

# Install only production dependencies; --include=dev is needed if the actor runs tests at build time.
RUN npm --quiet set progress=false \
 && npm install --omit=dev --no-optional \
 && echo "Installed NPM packages:" \
 && (npm list --omit=dev --all || true) \
 && echo "Node.js version:" \
 && node --version \
 && echo "NPM version:" \
 && npm --version

COPY --chown=myuser:myuser . ./

CMD npm start --silent
