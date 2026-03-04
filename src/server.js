const app = require("./app");
const config = require("./config");

app.listen(config.port, () => {
  console.log(
    JSON.stringify({
      level: "info",
      message: "server_started",
      url: `http://localhost:${config.port}`,
      nodeEnv: config.nodeEnv,
    })
  );
});
