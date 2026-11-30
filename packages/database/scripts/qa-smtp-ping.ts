import net from "node:net";

function tryPort(port: number) {
  return new Promise<void>((resolve) => {
    const socket = net.connect({ host: "smtp.gmail.com", port, timeout: 8000 }, () => {
      console.log("OK", port);
      socket.end();
      resolve();
    });
    socket.on("error", (error) => {
      console.log("FAIL", port, error.message);
      resolve();
    });
    socket.on("timeout", () => {
      console.log("TIMEOUT", port);
      socket.destroy();
      resolve();
    });
  });
}

async function main() {
  await tryPort(465);
  await tryPort(587);
}

main();
