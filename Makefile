WASM_OUT      = static/main.wasm
PROXY_OUT     = proxy/proxy
WASM_EXEC_OUT = static/wasm_exec.js
FRONTEND_OUT  = static/index.html
GOROOT       := $(shell go env GOROOT)

WASM_SRCS     := $(wildcard *.go) go.mod go.sum
PROXY_SRCS    := $(wildcard proxy/*.go) go.mod go.sum
FRONTEND_SRCS := $(shell find frontend/src -type f 2>/dev/null) \
                 frontend/index.html frontend/vite.config.ts frontend/tsconfig.json

.PHONY: all clean serve wasm proxy wasm_exec frontend

$(WASM_EXEC_OUT):
	cp "$(GOROOT)/lib/wasm/wasm_exec.js" static/ 2>/dev/null || \
	cp "$(GOROOT)/misc/wasm/wasm_exec.js" static/

$(WASM_OUT): $(WASM_SRCS)
	GOOS=js GOARCH=wasm go build -o $(WASM_OUT) .

$(PROXY_OUT): $(PROXY_SRCS)
	go build -o $(PROXY_OUT) ./proxy

# Install node deps once; sentinel keeps `make` from reinstalling every run.
frontend/node_modules/.package-lock.json: frontend/package.json
	cd frontend && npm install

# Build the React connection-manager UI into static/ (index.html + assets/).
$(FRONTEND_OUT): frontend/node_modules/.package-lock.json $(FRONTEND_SRCS)
	cd frontend && npm run build

wasm: $(WASM_OUT)

proxy: $(PROXY_OUT)

wasm_exec: $(WASM_EXEC_OUT)

frontend: $(FRONTEND_OUT)

all: wasm_exec wasm proxy frontend

clean:
	rm -f $(WASM_OUT) $(PROXY_OUT) $(WASM_EXEC_OUT) $(FRONTEND_OUT)
	rm -rf static/assets

serve: $(WASM_EXEC_OUT) $(WASM_OUT) $(PROXY_OUT) $(FRONTEND_OUT)
	-lsof -ti :8080 | xargs kill -9 2>/dev/null; true
	./$(PROXY_OUT) -listen :8080 -static static
