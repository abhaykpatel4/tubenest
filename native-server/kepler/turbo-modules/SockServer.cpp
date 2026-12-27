// Tiny HTTP server that runs inside the Fire Stick app:
//   GET  /api/list             {"ip","free","total","files":[{name,size,mtime}]}
//   POST /api/upload?name=X    raw request body is the file
//   POST /api/delete?name=X    delete a stored video
//   GET  /<code>               the page; every other device needs this code (k=<code>) for all of the API
//   POST /api/send?type=T&v=X  something for the app to do: typing, search, toggle, seekby, seekto, next, play
//   GET  /api/state            what is playing
//   POST /api/live?name&size   play a video that stays on the phone; the page then loops over
//   GET  /api/pull?id          ...which piece the player needs, and
//   POST /api/push?id&n        ...sending that piece
// Only for the app itself:
//   GET  /api/events?after=N   waits up to 20 s for something newer than N
//   POST /api/state?s=JSON     tells what is playing
//   POST /api/live?size=0      the phone's video was closed
//   GET|POST /api/link         the code; POST makes a new one
//   GET  /live/<id>            the phone's video, for the player
//   GET  /v/<name>             stream a video (supports Range for seeking)
#include "SockServer.h"

#include <arpa/inet.h>
#include <dirent.h>
#include <fcntl.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <netinet/in.h>
#include <signal.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <sys/time.h>
#include <unistd.h>

#include <algorithm>
#include <cerrno>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <thread>
#include <vector>

using namespace com::amazon::kepler::turbomodule;

namespace SockServerTurboModule {

namespace {

std::string urlDecode(const std::string& s) {
  std::string out;
  for (size_t i = 0; i < s.size(); i++) {
    if (s[i] == '%' && i + 2 < s.size()) {
      out += static_cast<char>(std::strtol(s.substr(i + 1, 2).c_str(), nullptr, 16));
      i += 2;
    } else if (s[i] == '+') {
      out += ' ';
    } else {
      out += s[i];
    }
  }
  return out;
}

std::string lower(std::string s) {
  std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) { return std::tolower(c); });
  return s;
}

std::string jsonEscape(const std::string& s) {
  std::string o;
  for (unsigned char c : s) {
    switch (c) {
      case '"': o += "\\\""; break;
      case '\\': o += "\\\\"; break;
      case '\n': o += "\\n"; break;
      case '\r': o += "\\r"; break;
      case '\t': o += "\\t"; break;
      default:
        if (c < 0x20) {
          char b[8];
          std::snprintf(b, sizeof(b), "\\u%04x", c);
          o += b;
        } else {
          o += static_cast<char>(c);
        }
    }
  }
  return o;
}

// Only plain file names: no folders, no hidden files, no "..".
bool safeName(const std::string& n) {
  return !n.empty() && n.size() < 240 && n[0] != '.' && n.find('/') == std::string::npos &&
         n.find('\\') == std::string::npos && n.find('\0') == std::string::npos;
}

std::string contentType(const std::string& name) {
  std::string l = lower(name);
  auto ends = [&](const char* e) {
    size_t n = std::strlen(e);
    return l.size() >= n && l.compare(l.size() - n, n, e) == 0;
  };
  if (ends(".mp4") || ends(".m4v")) return "video/mp4";
  if (ends(".webm")) return "video/webm";
  if (ends(".mkv")) return "video/x-matroska";
  if (ends(".mov")) return "video/quicktime";
  if (ends(".mp3")) return "audio/mpeg";
  if (ends(".m4a")) return "audio/mp4";
  return "application/octet-stream";
}

bool sendAll(int fd, const char* data, size_t len) {
  while (len > 0) {
    ssize_t n = send(fd, data, len, MSG_NOSIGNAL);
    if (n <= 0) {
      if (n < 0 && errno == EINTR) continue;
      return false;
    }
    data += n;
    len -= static_cast<size_t>(n);
  }
  return true;
}

bool sendStr(int fd, const std::string& s) { return sendAll(fd, s.data(), s.size()); }

const char* kCors =
    "Access-Control-Allow-Origin: *\r\n"
    "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
    "Access-Control-Allow-Headers: *\r\n";

const char* reason(int code) {
  switch (code) {
    case 200: return "OK";
    case 204: return "No Content";
    case 206: return "Partial Content";
    case 400: return "Bad Request";
    case 403: return "Forbidden";
    case 410: return "Gone";
    case 404: return "Not Found";
    case 413: return "Payload Too Large";
    case 416: return "Range Not Satisfiable";
    case 507: return "Insufficient Storage";
    default: return "Error";
  }
}

// The request comes from the stick itself (through 127.0.0.1 or its own network address).
bool fromThisDevice(int fd) {
  sockaddr_in peer{}, own{};
  socklen_t n = sizeof(peer), m = sizeof(own);
  if (getpeername(fd, reinterpret_cast<sockaddr*>(&peer), &n) != 0) return false;
  if ((ntohl(peer.sin_addr.s_addr) >> 24) == 127) return true;
  return getsockname(fd, reinterpret_cast<sockaddr*>(&own), &m) == 0 && peer.sin_addr.s_addr == own.sin_addr.s_addr;
}

std::string randomCode(size_t length) {
  static const char kLetters[] = "abcdefghjkmnpqrstuvwxyz23456789";  // none that look alike
  const size_t n = sizeof(kLetters) - 1;
  std::string out;
  int f = open("/dev/urandom", O_RDONLY);
  unsigned char b;
  while (f >= 0 && out.size() < length && read(f, &b, 1) == 1) {
    if (b < 256 / n * n) out += kLetters[b % n];
  }
  if (f >= 0) close(f);
  return out.size() == length ? out : "";
}

const long long kPiece = 1024 * 1024;  // same as PIECE in the phone page

struct Range {
  long long start = 0, end = -1;
  bool partial = false, valid = true;
};

Range parseRange(const std::map<std::string, std::string>& headers, long long size) {
  Range out;
  out.end = size - 1;
  auto r = headers.find("range");
  if (r == headers.end() || r->second.rfind("bytes=", 0) != 0 || size <= 0) return out;
  std::string spec = r->second.substr(6);
  size_t dash = spec.find('-');
  std::string a = spec.substr(0, dash), b = dash == std::string::npos ? "" : spec.substr(dash + 1);
  if (!a.empty()) {
    out.start = std::atoll(a.c_str());
    if (!b.empty()) out.end = std::min(size - 1, std::atoll(b.c_str()));
  } else if (!b.empty()) {
    out.start = std::max(0LL, size - std::atoll(b.c_str()));
  }
  out.valid = out.start >= 0 && out.start <= out.end && out.start < size;
  out.partial = true;
  return out;
}

std::string fileHeader(const Range& r, long long size, const std::string& type) {
  if (!r.valid) {
    return std::string("HTTP/1.1 416 Range Not Satisfiable\r\n") + kCors + "Content-Range: bytes */" + std::to_string(size) +
           "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
  }
  std::string h = std::string("HTTP/1.1 ") + (r.partial ? "206 Partial Content" : "200 OK") + "\r\n" + kCors +
                  "Content-Type: " + type + "\r\nAccept-Ranges: bytes\r\nContent-Length: " +
                  std::to_string(size > 0 ? r.end - r.start + 1 : 0) + "\r\nConnection: close\r\n";
  if (r.partial) {
    h += "Content-Range: bytes " + std::to_string(r.start) + "-" + std::to_string(r.end) + "/" + std::to_string(size) + "\r\n";
  }
  return h + "\r\n";
}

bool makeDirs(const std::string& path) {
  std::string cur;
  for (size_t i = 0; i < path.size(); i++) {
    cur += path[i];
    if ((path[i] == '/' && i > 0) || i + 1 == path.size()) {
      if (mkdir(cur.c_str(), 0755) != 0 && errno != EEXIST) return false;
    }
  }
  return true;
}

bool writable(const std::string& dir) {
  if (!makeDirs(dir)) return false;
  std::string probe = dir + "/.probe";
  int f = open(probe.c_str(), O_WRONLY | O_CREAT | O_TRUNC, 0644);
  if (f < 0) return false;
  close(f);
  unlink(probe.c_str());
  return true;
}

}  // namespace

SockServer::SockServer() {}
SockServer::~SockServer() noexcept {}

double SockServer::getMajorVersion() { return 1; }
double SockServer::getMinorVersion() { return 3; }
double SockServer::getPatchVersion() { return 0; }

void SockServer::setStatus(const std::string& s) {
  std::lock_guard<std::mutex> lock(mu_);
  status_ = s;
}

std::string SockServer::getStatus() {
  std::lock_guard<std::mutex> lock(mu_);
  return status_;
}

std::string SockServer::getStorageDir() {
  std::lock_guard<std::mutex> lock(mu_);
  return dir_;
}

std::string SockServer::getIpAddress() {
  struct ifaddrs* list = nullptr;
  if (getifaddrs(&list) != 0) return "";
  std::string best, fallback;
  for (auto* a = list; a; a = a->ifa_next) {
    if (!a->ifa_addr || a->ifa_addr->sa_family != AF_INET) continue;
    if (!(a->ifa_flags & IFF_UP) || (a->ifa_flags & IFF_LOOPBACK)) continue;
    char ip[INET_ADDRSTRLEN] = {0};
    inet_ntop(AF_INET, &reinterpret_cast<sockaddr_in*>(a->ifa_addr)->sin_addr, ip, sizeof(ip));
    std::string name = a->ifa_name ? a->ifa_name : "";
    if (name.rfind("wlan", 0) == 0 || name.rfind("eth", 0) == 0) {
      if (best.empty()) best = ip;
    } else if (fallback.empty()) {
      fallback = ip;
    }
  }
  freeifaddrs(list);
  return best.empty() ? fallback : best;
}

// Count regular (non-hidden) files in a folder; -1 if it can't be opened.
static int countFiles(const std::string& dir) {
  DIR* d = opendir(dir.c_str());
  if (!d) return -1;
  int n = 0;
  while (dirent* e = readdir(d)) {
    if (e->d_name[0] != '.') n++;
  }
  closedir(d);
  return n;
}

// Pick the storage folder. HOME is not always set (e.g. the first launch
// right after an install), so prefer whichever candidate already holds
// videos; otherwise use the first writable one.
static std::vector<std::string> storageDirs() {
  std::vector<std::string> candidates;
  if (const char* h = std::getenv("HOME")) candidates.push_back(std::string(h) + "/videos");
  if (const char* x = std::getenv("XDG_DATA_HOME")) candidates.push_back(std::string(x) + "/videos");
  candidates.push_back("/home/app_user/videos");
  candidates.push_back("/data/videos");
  return candidates;
}

std::string SockServer::pickStorageDir() {
  const std::vector<std::string> candidates = storageDirs();
  for (auto& c : candidates) {
    if (countFiles(c) > 0 && writable(c)) return c;
  }
  for (auto& c : candidates) {
    if (writable(c)) return c;
  }
  return "";
}

std::string SockServer::start(double port, std::string pageHtml) {
  {
    std::lock_guard<std::mutex> lock(mu_);
    page_ = pageHtml;
  }
  if (running_.exchange(true)) return "ok";
  signal(SIGPIPE, SIG_IGN);

  std::string dir = pickStorageDir();
  if (dir.empty()) {
    running_ = false;
    return "no writable storage folder found";
  }
  {
    std::lock_guard<std::mutex> lock(mu_);
    dir_ = dir;
  }
  loadKey(false);
  if (key_.empty()) {
    running_ = false;
    return "could not make a private link";
  }

  int fd = socket(AF_INET, SOCK_STREAM, 0);
  if (fd < 0) {
    running_ = false;
    return std::string("socket() failed: ") + std::strerror(errno);
  }
  int one = 1;
  setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_addr.s_addr = htonl(INADDR_ANY);
  addr.sin_port = htons(static_cast<uint16_t>(port));
  if (bind(fd, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) < 0 || listen(fd, 16) < 0) {
    std::string err = std::string("bind/listen failed: ") + std::strerror(errno);
    close(fd);
    running_ = false;
    return err;
  }
  setStatus("listening on port " + std::to_string(static_cast<int>(port)) + ", storing in " + dir);
  std::thread([this, fd]() { acceptLoop(fd); }).detach();
  return "ok";
}

void SockServer::acceptLoop(int fd) {
  for (;;) {
    int c = accept(fd, nullptr, nullptr);
    if (c < 0) {
      if (errno != EINTR) usleep(100000);
      continue;
    }
    std::thread([this, c]() {
      handle(c);
      close(c);
    }).detach();
  }
}

bool SockServer::readRequest(int client, Request& req) {
  timeval tv{30, 0};
  setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
  std::string buf;
  char tmp[4096];
  size_t end = std::string::npos;
  while ((end = buf.find("\r\n\r\n")) == std::string::npos) {
    if (buf.size() > 32768) return false;
    ssize_t n = recv(client, tmp, sizeof(tmp), 0);
    if (n <= 0) return false;
    buf.append(tmp, static_cast<size_t>(n));
  }
  std::string head = buf.substr(0, end);
  req.bodyStart = buf.substr(end + 4);

  size_t lineEnd = head.find("\r\n");
  std::string first = head.substr(0, lineEnd);
  size_t s1 = first.find(' '), s2 = first.find(' ', s1 + 1);
  if (s1 == std::string::npos || s2 == std::string::npos) return false;
  req.method = first.substr(0, s1);
  std::string target = first.substr(s1 + 1, s2 - s1 - 1);
  size_t q = target.find('?');
  req.path = urlDecode(target.substr(0, q));
  if (req.path.empty() || req.path[0] != '/') return false;
  if (q != std::string::npos) {
    std::string qs = target.substr(q + 1);
    size_t pos = 0;
    while (pos <= qs.size()) {
      size_t amp = qs.find('&', pos);
      std::string kv = qs.substr(pos, amp == std::string::npos ? std::string::npos : amp - pos);
      size_t eq = kv.find('=');
      if (eq != std::string::npos) req.query[kv.substr(0, eq)] = urlDecode(kv.substr(eq + 1));
      if (amp == std::string::npos) break;
      pos = amp + 1;
    }
  }
  size_t pos = lineEnd == std::string::npos ? head.size() : lineEnd + 2;
  while (pos < head.size()) {
    size_t e = head.find("\r\n", pos);
    std::string line = head.substr(pos, e == std::string::npos ? std::string::npos : e - pos);
    size_t c = line.find(':');
    if (c != std::string::npos) {
      std::string v = line.substr(c + 1);
      v.erase(0, v.find_first_not_of(' '));
      req.headers[lower(line.substr(0, c))] = v;
    }
    if (e == std::string::npos) break;
    pos = e + 2;
  }
  return true;
}

void SockServer::sendSimple(int client, int code, const std::string& type, const std::string& body) {
  std::string h = "HTTP/1.1 " + std::to_string(code) + " " + reason(code) + "\r\n" + kCors +
                  "Content-Type: " + type + "\r\nContent-Length: " + std::to_string(body.size()) +
                  "\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
  sendStr(client, h);
  sendStr(client, body);
}

const char* kLocked =
    "<!DOCTYPE html><meta charset=utf-8><meta name=viewport content='width=device-width'><title>TubeNest</title>"
    "<body style='margin:0;padding:40px 24px;background:#0f0f12;color:#f2f2f5;font:18px/1.5 system-ui,sans-serif'>"
    "<h1>TubeNest</h1><p>This TV has a private link. Scan the QR code on the TV, or type the whole address shown "
    "there, including the letters after the slash.</p>";

// Reads the code from the stick, or makes one.
void SockServer::loadKey(bool makeNew) {
  std::string path = getStorageDir() + "/.phonekey", key;
  if (!makeNew) {
    // The code must not change by itself, so look in every folder that may have been in use.
    std::vector<std::string> dirs = storageDirs();
    dirs.insert(dirs.begin(), getStorageDir());
    for (auto& d : dirs) {
      if (key.size() == 6) break;
      if (FILE* f = std::fopen((d + "/.phonekey").c_str(), "r")) {
        char b[32] = {0};
        key = std::fgets(b, sizeof(b), f) ? b : "";
        std::fclose(f);
      }
    }
  }
  if (key.size() != 6) key = randomCode(6);
  if (key.size() == 6) {
    int f = open(path.c_str(), O_WRONLY | O_CREAT | O_TRUNC, 0600);
    if (f >= 0) {
      if (write(f, key.data(), key.size()) < 0) setStatus("could not save the private link");
      close(f);
    }
  }
  std::lock_guard<std::mutex> lock(mu_);
  key_ = key;
}

// Wrong codes are answered slowly and one at a time, so they can't be tried out.
bool SockServer::allowed(int client, const Request& req) {
  if (fromThisDevice(client)) return true;
  auto k = req.query.find("k");
  std::string given = k != req.query.end() ? k->second : req.path.substr(1);
  {
    std::lock_guard<std::mutex> lock(mu_);
    if (!key_.empty() && given == key_) return true;
  }
  if (given.empty()) return false;
  if (++wrongKeys_ < 20) {
    std::lock_guard<std::mutex> one(wrongKeyMu_);
    usleep(300000);
  }
  --wrongKeys_;
  return false;
}

void SockServer::handle(int client) {
  Request req;
  if (!readRequest(client, req)) return;
  const bool get = req.method == "GET", post = req.method == "POST";
  if (req.method == "OPTIONS") return sendSimple(client, 204, "text/plain", "");
  if (!allowed(client, req)) return sendSimple(client, 403, "text/html; charset=utf-8", kLocked);
  const bool local = fromThisDevice(client);
  const std::string& p = req.path;
  if (get && p == "/api/list") return handleList(client);
  if (post && p == "/api/upload") return handleUpload(client, req);
  if (post && p == "/api/delete") return handleDelete(client, req);
  if (post && p == "/api/send") return handleSend(client, req);
  if (p == "/api/state") return handleState(client, req, local);
  if (post && p == "/api/live") return handleLiveStart(client, req);
  if (get && p == "/api/pull") return handleLivePull(client, req);
  if (post && p == "/api/push") return handleLivePush(client, req);
  if ((get || req.method == "HEAD") && p.rfind("/v/", 0) == 0) return handleFile(client, req, p.substr(3));
  if (local && get && p == "/api/events") return handleEvents(client, req);
  if (local && p == "/api/link") return handleLink(client, req);
  if (local && p.rfind("/live/", 0) == 0) return handleLiveFile(client, req);
  std::string page;
  {
    std::lock_guard<std::mutex> lock(mu_);
    if (get && (p == "/" + key_ || (local && p == "/"))) page = page_;
  }
  if (page.empty()) return sendSimple(client, 404, "text/plain", "not found");
  sendSimple(client, 200, "text/html; charset=utf-8", page);
}

void SockServer::handleLink(int client, Request& req) {
  if (req.method == "POST") loadKey(true);
  std::string key;
  {
    std::lock_guard<std::mutex> lock(mu_);
    key = key_;
  }
  sendSimple(client, 200, "application/json", "{\"key\":\"" + key + "\"}");
}

void SockServer::handleList(int client) {
  std::string dir = getStorageDir();
  struct Entry {
    std::string name;
    long long size;
    long long mtime;
  };
  std::vector<Entry> files;
  if (DIR* d = opendir(dir.c_str())) {
    while (dirent* e = readdir(d)) {
      std::string n = e->d_name;
      if (n.empty() || n[0] == '.') continue;
      struct stat st{};
      if (stat((dir + "/" + n).c_str(), &st) == 0 && S_ISREG(st.st_mode)) {
        files.push_back({n, static_cast<long long>(st.st_size), static_cast<long long>(st.st_mtime)});
      }
    }
    closedir(d);
  }
  std::sort(files.begin(), files.end(), [](const Entry& a, const Entry& b) { return a.mtime > b.mtime; });
  struct statvfs vfs{};
  long long freeB = 0, totalB = 0;
  if (statvfs(dir.c_str(), &vfs) == 0) {
    freeB = static_cast<long long>(vfs.f_bavail) * static_cast<long long>(vfs.f_frsize);
    totalB = static_cast<long long>(vfs.f_blocks) * static_cast<long long>(vfs.f_frsize);
  }
  std::string j = "{\"ip\":\"" + jsonEscape(getIpAddress()) + "\",\"free\":" + std::to_string(freeB) +
                  ",\"total\":" + std::to_string(totalB) + ",\"dir\":\"" + jsonEscape(dir) + "\",\"files\":[";
  for (size_t i = 0; i < files.size(); i++) {
    if (i) j += ",";
    j += "{\"name\":\"" + jsonEscape(files[i].name) + "\",\"size\":" + std::to_string(files[i].size) +
         ",\"mtime\":" + std::to_string(files[i].mtime) + "}";
  }
  j += "]}";
  sendSimple(client, 200, "application/json", j);
}

void SockServer::handleUpload(int client, Request& req) {
  std::string name = req.query["name"];
  if (!safeName(name)) return sendSimple(client, 400, "text/plain", "bad file name");
  auto it = req.headers.find("content-length");
  if (it == req.headers.end()) return sendSimple(client, 400, "text/plain", "missing Content-Length");
  long long total = std::atoll(it->second.c_str());
  std::string dir = getStorageDir();

  struct statvfs vfs{};
  if (statvfs(dir.c_str(), &vfs) == 0) {
    long long freeB = static_cast<long long>(vfs.f_bavail) * static_cast<long long>(vfs.f_frsize);
    if (total + 50LL * 1024 * 1024 > freeB) {
      return sendSimple(client, 507, "text/plain", "Not enough space on the Fire Stick");
    }
  }

  // Avoid overwriting: "name (1).mp4", "name (2).mp4", ...
  std::string finalName = name;
  for (int n = 1; access((dir + "/" + finalName).c_str(), F_OK) == 0 && n < 1000; n++) {
    size_t dot = name.rfind('.');
    std::string base = dot == std::string::npos ? name : name.substr(0, dot);
    std::string ext = dot == std::string::npos ? "" : name.substr(dot);
    finalName = base + " (" + std::to_string(n) + ")" + ext;
  }
  std::string part = dir + "/.upload-" + std::to_string(reinterpret_cast<uintptr_t>(&req)) + ".part";
  int f = open(part.c_str(), O_WRONLY | O_CREAT | O_TRUNC, 0644);
  if (f < 0) return sendSimple(client, 500, "text/plain", std::string("cannot write: ") + std::strerror(errno));

  setStatus("receiving " + finalName);
  long long got = 0;
  bool ok = true;
  if (!req.bodyStart.empty()) {
    size_t take = static_cast<size_t>(std::min<long long>(total, static_cast<long long>(req.bodyStart.size())));
    ok = write(f, req.bodyStart.data(), take) == static_cast<ssize_t>(take);
    got = static_cast<long long>(take);
  }
  std::vector<char> buf(256 * 1024);
  while (ok && got < total) {
    ssize_t n = recv(client, buf.data(), static_cast<size_t>(std::min<long long>(total - got, static_cast<long long>(buf.size()))), 0);
    if (n <= 0) {
      if (n < 0 && errno == EINTR) continue;
      ok = false;
      break;
    }
    if (write(f, buf.data(), static_cast<size_t>(n)) != n) {
      ok = false;
      break;
    }
    got += n;
  }
  close(f);
  if (!ok || got != total) {
    unlink(part.c_str());
    setStatus("upload of " + finalName + " failed");
    return sendSimple(client, 400, "text/plain", "upload interrupted");
  }
  rename(part.c_str(), (dir + "/" + finalName).c_str());
  setStatus("saved " + finalName);
  sendSimple(client, 200, "application/json", "{\"ok\":true,\"name\":\"" + jsonEscape(finalName) + "\"}");
}

void SockServer::handleDelete(int client, Request& req) {
  std::string name = req.query["name"];
  if (!safeName(name)) return sendSimple(client, 400, "text/plain", "bad file name");
  if (unlink((getStorageDir() + "/" + name).c_str()) != 0) {
    return sendSimple(client, 404, "text/plain", "not found");
  }
  setStatus("deleted " + name);
  sendSimple(client, 200, "application/json", "{\"ok\":true}");
}

void SockServer::pushEvent(const std::string& type, const std::string& value) {
  {
    std::lock_guard<std::mutex> lock(mu_);
    events_.emplace_back(++eventSeq_, "{\"type\":\"" + jsonEscape(type) + "\",\"v\":\"" + jsonEscape(value) + "\"}");
    if (events_.size() > 50) events_.pop_front();
  }
  eventCv_.notify_all();
}

void SockServer::handleSend(int client, Request& req) {
  static const std::set<std::string> kTypes = {"typing", "search", "toggle", "seekby", "seekto", "next", "play"};
  const std::string& type = req.query["type"];
  const std::string& v = req.query["v"];
  if (!kTypes.count(type) || v.size() > 1000) return sendSimple(client, 400, "text/plain", "bad request");
  pushEvent(type, v);
  sendSimple(client, 200, "application/json", "{\"ok\":true}");
}

void SockServer::handleEvents(int client, Request& req) {
  long long after = std::atoll(req.query["after"].c_str());
  std::string list;
  long long seq;
  {
    std::unique_lock<std::mutex> lock(mu_);
    eventCv_.wait_for(lock, std::chrono::seconds(20), [&]() { return eventSeq_ > after; });
    seq = eventSeq_;
    for (auto& e : events_) {
      if (e.first > after) list += (list.empty() ? "" : ",") + e.second;
    }
  }
  sendSimple(client, 200, "application/json", "{\"seq\":" + std::to_string(seq) + ",\"events\":[" + list + "]}");
}

void SockServer::handleState(int client, Request& req, bool local) {
  if (req.method == "POST") {
    if (!local) return sendSimple(client, 403, "text/plain", "not allowed");
    {
      std::lock_guard<std::mutex> lock(mu_);
      state_ = req.query["s"];
      stateAt_ = Clock::now();
    }
    return sendSimple(client, 200, "application/json", "{\"ok\":true}");
  }
  // The app only reports while a phone is looking, so tell it now and then.
  bool ask = false;
  std::string s = "null";
  {
    std::lock_guard<std::mutex> lock(mu_);
    auto now = Clock::now();
    if (now - askedAt_ > std::chrono::seconds(5)) {
      askedAt_ = now;
      ask = true;
    }
    if (!state_.empty() && now - stateAt_ < std::chrono::seconds(4)) s = state_;
  }
  if (ask) pushEvent("watch", "");
  sendSimple(client, 200, "application/json", s);
}

void SockServer::handleLiveStart(int client, Request& req) {
  long long size = std::atoll(req.query["size"].c_str());
  std::string name = req.query["name"], id = randomCode(12);
  if (fromThisDevice(client) && size == 0) {  // the app closed the video
    {
      std::lock_guard<std::mutex> lock(liveMu_);
      liveId_.clear();
      liveChunks_.clear();
      liveOrder_.clear();
    }
    liveCv_.notify_all();
    return sendSimple(client, 200, "application/json", "{\"ok\":true}");
  }
  if (size <= 0 || name.empty() || name.size() > 500 || id.empty()) return sendSimple(client, 400, "text/plain", "bad request");
  {
    std::lock_guard<std::mutex> lock(liveMu_);
    liveId_ = id;
    liveName_ = name;
    liveSize_ = size;
    liveChunks_.clear();
    liveOrder_.clear();
    liveWanted_.clear();
    liveAsked_.clear();
  }
  liveCv_.notify_all();
  pushEvent("stream", id + "/" + name);
  sendSimple(client, 200, "application/json", "{\"id\":\"" + id + "\"}");
}

// Waits for a piece the player needs. 410: something else is playing now.
void SockServer::handleLivePull(int client, Request& req) {
  std::string id = req.query["id"];
  long long n = -1;
  bool gone;
  {
    std::unique_lock<std::mutex> lock(liveMu_);
    liveCv_.wait_for(lock, std::chrono::seconds(15), [&]() { return liveId_ != id || !liveWanted_.empty(); });
    gone = liveId_ != id;
    if (!gone && !liveWanted_.empty()) {
      n = *liveWanted_.begin();
      liveWanted_.erase(liveWanted_.begin());
      liveAsked_[n] = Clock::now();
    }
  }
  if (gone) return sendSimple(client, 410, "text/plain", "gone");
  sendSimple(client, 200, "application/json", "{\"n\":" + std::to_string(n) + "}");
}

void SockServer::handleLivePush(int client, Request& req) {
  std::string id = req.query["id"];
  long long n = std::atoll(req.query["n"].c_str()), length = std::atoll(req.headers["content-length"].c_str()), expected = 0;
  if (n < 0 || n > (1LL << 40)) return sendSimple(client, 400, "text/plain", "bad piece");
  {
    std::lock_guard<std::mutex> lock(liveMu_);
    if (liveId_ != id) return sendSimple(client, 410, "text/plain", "gone");
    expected = std::min(kPiece, liveSize_ - n * kPiece);
  }
  if (expected <= 0 || length != expected || req.bodyStart.size() > static_cast<size_t>(length)) {
    return sendSimple(client, 400, "text/plain", "bad piece");
  }
  auto data = std::make_shared<std::string>(std::move(req.bodyStart));
  size_t got = data->size();
  data->resize(static_cast<size_t>(length));
  while (got < data->size()) {
    ssize_t r = recv(client, &(*data)[got], data->size() - got, 0);
    if (r < 0 && errno == EINTR) continue;
    if (r <= 0) return;
    got += static_cast<size_t>(r);
  }
  {
    std::lock_guard<std::mutex> lock(liveMu_);
    if (liveId_ == id) {
      liveAsked_.erase(n);
      if (!liveChunks_.count(n)) liveOrder_.push_back(n);
      liveChunks_[n] = data;
      while (liveOrder_.size() > 16) {
        liveChunks_.erase(liveOrder_.front());
        liveOrder_.pop_front();
      }
    }
  }
  liveCv_.notify_all();
  sendSimple(client, 200, "application/json", "{\"ok\":true}");
}

// One piece of the phone's video, asking for it and the next few. Null: the phone is gone.
std::shared_ptr<std::string> SockServer::liveChunk(const std::string& id, long long index) {
  const auto giveUp = Clock::now() + std::chrono::seconds(70);
  std::unique_lock<std::mutex> lock(liveMu_);
  while (liveId_ == id) {
    const auto now = Clock::now();
    bool asked = false;
    for (long long n = index; n < index + 4 && n * kPiece < liveSize_; n++) {
      auto a = liveAsked_.find(n);
      bool waiting = a != liveAsked_.end() && now - a->second < std::chrono::seconds(8);
      if (!liveChunks_.count(n) && !waiting && liveWanted_.insert(n).second) asked = true;
    }
    if (asked) liveCv_.notify_all();
    auto found = liveChunks_.find(index);
    if (found != liveChunks_.end()) return found->second;
    if (now > giveUp) return nullptr;
    liveCv_.wait_for(lock, std::chrono::seconds(1));
  }
  return nullptr;
}

void SockServer::handleLiveFile(int client, Request& req) {
  std::string id = req.path.substr(6), name;
  long long size = 0;
  {
    std::lock_guard<std::mutex> lock(liveMu_);
    if (id == liveId_) {
      name = liveName_;
      size = liveSize_;
    }
  }
  if (size <= 0) return sendSimple(client, 404, "text/plain", "not found");
  Range r = parseRange(req.headers, size);
  if (!sendStr(client, fileHeader(r, size, contentType(name))) || !r.valid || req.method == "HEAD") return;
  for (long long at = r.start; at <= r.end;) {
    auto piece = liveChunk(id, at / kPiece);
    if (!piece) return;
    long long from = at % kPiece, n = std::min(static_cast<long long>(piece->size()) - from, r.end - at + 1);
    if (n <= 0 || !sendAll(client, piece->data() + from, static_cast<size_t>(n))) return;
    at += n;
  }
}

void SockServer::handleFile(int client, Request& req, const std::string& name) {
  if (!safeName(name)) return sendSimple(client, 400, "text/plain", "bad file name");
  std::string path = getStorageDir() + "/" + name;
  int f = open(path.c_str(), O_RDONLY);
  if (f < 0) return sendSimple(client, 404, "text/plain", "not found");
  struct stat st{};
  fstat(f, &st);
  long long size = static_cast<long long>(st.st_size);
  Range r = parseRange(req.headers, size);
  if (!sendStr(client, fileHeader(r, size, contentType(name))) || !r.valid || req.method == "HEAD") {
    close(f);
    return;
  }
  long long start = r.start, len = size > 0 ? r.end - r.start + 1 : 0;
  lseek(f, static_cast<off_t>(start), SEEK_SET);
  std::vector<char> buf(256 * 1024);
  while (len > 0) {
    ssize_t n = read(f, buf.data(), static_cast<size_t>(std::min<long long>(len, static_cast<long long>(buf.size()))));
    if (n <= 0 || !sendAll(client, buf.data(), static_cast<size_t>(n))) break;
    len -= n;
  }
  close(f);
}

}  // namespace SockServerTurboModule
