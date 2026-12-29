FROM node:20-alpine

WORKDIR /app
COPY . /app

# Default runs verifier against WORKSPACE_DIR (defaults to /app/workspace).
# To verify a candidate solution, apply its patch to workspace and set WORKSPACE_DIR=/app/workspace.
CMD ["node", "verifier/run_all.js"]
