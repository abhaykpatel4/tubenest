#include "generated/SockServerSpec.h"

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <deque>
#include <map>
#include <memory>
#include <mutex>
#include <set>
#include <string>

namespace SockServerTurboModule {

class SockServer : public SockServerSpec {
 public:
  SockServer();
  ~SockServer() noexcept;

  double getMajorVersion() override;
  double getMinorVersion() override;
  double getPatchVersion() override;
  std::string start(double port, std::string pageHtml) override;
  std::string getStatus() override;
  std::string getIpAddress() override;
  std::string getStorageDir() override;

 private:
  struct Request {
    std::string method, path;
    std::map<std::string, std::string> query, headers;
    std::string bodyStart;  // bytes already read past the headers
  };

  void acceptLoop(int fd);
  void handle(int client);
  bool readRequest(int client, Request& req);
  void sendSimple(int client, int code, const std::string& type, const std::string& body);
  void handleList(int client);
  void handleUpload(int client, Request& req);
  void handleDelete(int client, Request& req);
  void handleSend(int client, Request& req);
  void handleEvents(int client, Request& req);
  void handleState(int client, Request& req, bool local);
  void handleLink(int client, Request& req);
  void handleLiveStart(int client, Request& req);
  void handleLivePull(int client, Request& req);
  void handleLivePush(int client, Request& req);
  void handleLiveFile(int client, Request& req);
  std::shared_ptr<std::string> liveChunk(const std::string& id, long long index);
  void pushEvent(const std::string& type, const std::string& value);
  void loadKey(bool makeNew);
  bool allowed(int client, const Request& req);
  void handleFile(int client, Request& req, const std::string& name);
  std::string pickStorageDir();
  void setStatus(const std::string& s);

  std::atomic<bool> running_{false};
  std::mutex mu_;
  std::string status_ = "not started";
  std::string page_;
  std::string dir_;

  // The code in the phone page's address. Other devices need it for everything.
  std::string key_;
  std::mutex wrongKeyMu_;
  std::atomic<int> wrongKeys_{0};

  // What phones ask the app to do; the app collects them.
  std::condition_variable eventCv_;
  long long eventSeq_ = 0;
  std::deque<std::pair<long long, std::string>> events_;

  // What is playing, as told by the app.
  using Clock = std::chrono::steady_clock;
  std::string state_;
  Clock::time_point stateAt_{}, askedAt_{};

  // A video that stays on the phone: the page hands over the pieces the player asks for.
  std::mutex liveMu_;
  std::condition_variable liveCv_;
  std::string liveId_, liveName_;
  long long liveSize_ = 0;
  std::map<long long, std::shared_ptr<std::string>> liveChunks_;
  std::deque<long long> liveOrder_;
  std::set<long long> liveWanted_;
  std::map<long long, Clock::time_point> liveAsked_;
};

}  // namespace SockServerTurboModule
