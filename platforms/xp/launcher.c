/*
 * Octabrix for older Windows (XP SP3, Vista, 7): the launcher.
 *
 * The game is a web page. Windows XP has no browser that can run it, so this build brings one:
 * Supermium, an open-source Chromium that still runs on XP (supermium\ beside this file). The
 * launcher serves the game's files (game\) to that browser on 127.0.0.1 at a free port, opens it as
 * an app window (no address bar, its own profile in profile\), and quits when the window closes.
 * Pages served from 127.0.0.1 are allowed by the game's server, so online play works as on the
 * website; single player works without a connection.
 *
 * Plain Win32 and Winsock: builds with any 32-bit MinGW (i686-w64-mingw32-gcc, msvcrt), see
 * build.sh / build.cmd. Only APIs that XP SP3 has.
 *
 *   OctabrixXP.exe                 start the game
 *   OctabrixXP.exe --software      software rendering (no 3D driver, or a broken one)
 *   OctabrixXP.exe --serve-only    serve the game and print the address (tests)
 */
#define _WIN32_WINNT 0x0501
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <stdio.h>
#include <string.h>

#define BUF 65536

static char g_root[MAX_PATH];   /* ...\game, no trailing slash */
static char g_dir[MAX_PATH];    /* the folder this exe is in, no trailing slash */

static const char *mime(const char *path) {
  const char *e = strrchr(path, '.');
  if (!e) return "application/octet-stream";
  if (!_stricmp(e, ".html")) return "text/html; charset=utf-8";
  if (!_stricmp(e, ".js") || !_stricmp(e, ".mjs")) return "text/javascript; charset=utf-8";
  if (!_stricmp(e, ".css")) return "text/css; charset=utf-8";
  if (!_stricmp(e, ".json") || !_stricmp(e, ".webmanifest")) return "application/json";
  if (!_stricmp(e, ".wasm")) return "application/wasm";
  if (!_stricmp(e, ".png")) return "image/png";
  if (!_stricmp(e, ".jpg") || !_stricmp(e, ".jpeg")) return "image/jpeg";
  if (!_stricmp(e, ".gif")) return "image/gif";
  if (!_stricmp(e, ".svg")) return "image/svg+xml";
  if (!_stricmp(e, ".ico")) return "image/x-icon";
  if (!_stricmp(e, ".ogg")) return "audio/ogg";
  if (!_stricmp(e, ".mp3")) return "audio/mpeg";
  if (!_stricmp(e, ".wav")) return "audio/wav";
  if (!_stricmp(e, ".xm") || !_stricmp(e, ".it") || !_stricmp(e, ".mod") || !_stricmp(e, ".s3m")) return "application/octet-stream";
  if (!_stricmp(e, ".ttf")) return "font/ttf";
  if (!_stricmp(e, ".woff2")) return "font/woff2";
  if (!_stricmp(e, ".txt") || !_stricmp(e, ".md")) return "text/plain; charset=utf-8";
  return "application/octet-stream";
}

static void send_all(SOCKET s, const char *p, int n) {
  while (n > 0) {
    int k = send(s, p, n, 0);
    if (k <= 0) return;
    p += k;
    n -= k;
  }
}

static void reply(SOCKET s, const char *status, const char *type, const char *body) {
  char h[512];
  int n = (int)strlen(body);
  _snprintf(h, sizeof h, "HTTP/1.1 %s\r\nContent-Type: %s\r\nContent-Length: %d\r\nConnection: close\r\n\r\n", status, type, n);
  send_all(s, h, (int)strlen(h));
  send_all(s, body, n);
}

static int hexval(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

/* One request: GET (or HEAD) of a file under game\. Anything else is refused. */
static DWORD WINAPI serve_one(LPVOID arg) {
  SOCKET s = (SOCKET)(UINT_PTR)arg;
  char req[4096];
  int got = 0;
  /* read the request line and headers (we only need the first line) */
  while (got < (int)sizeof req - 1) {
    int k = recv(s, req + got, (int)sizeof req - 1 - got, 0);
    if (k <= 0) break;
    got += k;
    req[got] = 0;
    if (strstr(req, "\r\n\r\n")) break;
  }
  req[got] = 0;
  int head = !strncmp(req, "HEAD ", 5);
  if (strncmp(req, "GET ", 4) && !head) {
    reply(s, "405 Method Not Allowed", "text/plain", "GET only");
    closesocket(s);
    return 0;
  }
  char *p = req + (head ? 5 : 4);
  char *end = strchr(p, ' ');
  if (!end) {
    closesocket(s);
    return 0;
  }
  *end = 0;
  char *q = strpbrk(p, "?#");
  if (q) *q = 0;
  /* decode %xx; refuse anything that climbs out of the game folder */
  char path[1024];
  int n = 0;
  for (char *c = p; *c && n < (int)sizeof path - 1; c++) {
    if (*c == '%' && hexval(c[1]) >= 0 && hexval(c[2]) >= 0) {
      path[n++] = (char)(hexval(c[1]) * 16 + hexval(c[2]));
      c += 2;
    } else path[n++] = *c == '/' ? '\\' : *c;
  }
  path[n] = 0;
  if (strstr(path, "..") || strchr(path, ':') || path[0] != '\\') {
    reply(s, "403 Forbidden", "text/plain", "no");
    closesocket(s);
    return 0;
  }
  char file[MAX_PATH * 2];
  if (!strcmp(path, "\\")) _snprintf(file, sizeof file, "%s\\index.html", g_root);
  else _snprintf(file, sizeof file, "%s%s", g_root, path);
  file[sizeof file - 1] = 0;
  DWORD attr = GetFileAttributesA(file);
  if (attr != INVALID_FILE_ATTRIBUTES && (attr & FILE_ATTRIBUTE_DIRECTORY)) {
    strncat(file, "\\index.html", sizeof file - strlen(file) - 1);
  }
  HANDLE f = CreateFileA(file, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
  if (f == INVALID_HANDLE_VALUE) {
    reply(s, "404 Not Found", "text/plain", "not found");
    closesocket(s);
    return 0;
  }
  DWORD size = GetFileSize(f, NULL);
  char h[512];
  /* no caching: an updated game folder is seen at once */
  _snprintf(h, sizeof h, "HTTP/1.1 200 OK\r\nContent-Type: %s\r\nContent-Length: %lu\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n", mime(file), (unsigned long)size);
  send_all(s, h, (int)strlen(h));
  if (!head) {
    char *buf = (char *)HeapAlloc(GetProcessHeap(), 0, BUF);
    DWORD rd;
    while (buf && ReadFile(f, buf, BUF, &rd, NULL) && rd > 0) send_all(s, buf, (int)rd);
    if (buf) HeapFree(GetProcessHeap(), 0, buf);
  }
  CloseHandle(f);
  shutdown(s, SD_SEND);
  closesocket(s);
  return 0;
}

static DWORD WINAPI accept_loop(LPVOID arg) {
  SOCKET ls = (SOCKET)(UINT_PTR)arg;
  for (;;) {
    SOCKET c = accept(ls, NULL, NULL);
    if (c == INVALID_SOCKET) return 0;
    HANDLE t = CreateThread(NULL, 0, serve_one, (LPVOID)(UINT_PTR)c, 0, NULL);
    if (t) CloseHandle(t);
    else closesocket(c);
  }
}

static void fail(const char *msg) {
  MessageBoxA(NULL, msg, "Octabrix", MB_OK | MB_ICONERROR);
  ExitProcess(1);
}

int main(int argc, char **argv) {
  int software = 0, serveOnly = 0;
  for (int i = 1; i < argc; i++) {
    if (!strcmp(argv[i], "--software")) software = 1;
    if (!strcmp(argv[i], "--serve-only")) serveOnly = 1;
  }
  GetModuleFileNameA(NULL, g_dir, MAX_PATH);
  char *slash = strrchr(g_dir, '\\');
  if (slash) *slash = 0;
  _snprintf(g_root, sizeof g_root, "%s\\game", g_dir);
  if (GetFileAttributesA(g_root) == INVALID_FILE_ATTRIBUTES) fail("The game folder (game) is missing next to OctabrixXP.exe.");

  WSADATA wsa;
  if (WSAStartup(MAKEWORD(2, 2), &wsa)) fail("Networking could not start.");
  SOCKET ls = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
  struct sockaddr_in a;
  memset(&a, 0, sizeof a);
  a.sin_family = AF_INET;
  a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  /* the same port each time keeps the game's saved settings (they belong to the address);
     the next ones if it is taken */
  int port = 0;
  for (int pt = 47811; pt < 47831; pt++) {
    a.sin_port = htons((u_short)pt);
    if (bind(ls, (struct sockaddr *)&a, sizeof a) == 0) {
      port = pt;
      break;
    }
  }
  if (!port || listen(ls, 64)) fail("Could not open a local port for the game.");
  HANDLE th = CreateThread(NULL, 0, accept_loop, (LPVOID)(UINT_PTR)ls, 0, NULL);
  if (!th) fail("Could not start the game's file server.");

  char url[128];
  _snprintf(url, sizeof url, "http://127.0.0.1:%d/?app=xp", port);
  if (serveOnly) {
    printf("%s\n", url);
    fflush(stdout);
    Sleep(INFINITE);
  }

  char exe[MAX_PATH * 2], cmd[4096];
  _snprintf(exe, sizeof exe, "%s\\supermium\\chrome.exe", g_dir);
  if (GetFileAttributesA(exe) == INVALID_FILE_ATTRIBUTES) fail("The browser (supermium\\chrome.exe) is missing next to OctabrixXP.exe.");
  /* WebGL 2 on XP: ANGLE over the OpenGL driver (D3D11 does not exist there); --software uses
     SwiftShader instead. Its own profile, no first-run pages, no background services. */
  _snprintf(cmd, sizeof cmd,
            "\"%s\" --app=%s --user-data-dir=\"%s\\profile\" --no-first-run --no-default-browser-check "
            "--disable-background-networking --disable-sync --disable-extensions --disable-component-update "
            "--autoplay-policy=no-user-gesture-required --window-size=1280,800 %s",
            exe, url, g_dir,
            software ? "--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader"
                     : "--use-gl=angle --use-angle=gl --ignore-gpu-blocklist --enable-webgl2-compute-context");
  STARTUPINFOA si;
  PROCESS_INFORMATION pi;
  memset(&si, 0, sizeof si);
  si.cb = sizeof si;
  if (!CreateProcessA(NULL, cmd, NULL, NULL, FALSE, 0, NULL, g_dir, &si, &pi)) fail("Could not start the browser (supermium\\chrome.exe).");
  /* Chromium hands the window to a child and may exit early when another copy runs with the
     same profile; wait until no window of ours is left: the main process, then the profile lock */
  WaitForSingleObject(pi.hProcess, INFINITE);
  CloseHandle(pi.hThread);
  CloseHandle(pi.hProcess);
  char lock[MAX_PATH * 2];
  _snprintf(lock, sizeof lock, "%s\\profile\\lockfile", g_dir);
  for (;;) {
    HANDLE h = CreateFileA(lock, GENERIC_READ | GENERIC_WRITE, 0, NULL, OPEN_EXISTING, 0, NULL);
    if (h == INVALID_HANDLE_VALUE && GetLastError() == ERROR_SHARING_VIOLATION) {
      Sleep(1000);
      continue;
    }
    if (h != INVALID_HANDLE_VALUE) CloseHandle(h);
    break;
  }
  closesocket(ls);
  WSACleanup();
  return 0;
}
