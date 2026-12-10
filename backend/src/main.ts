import http from 'http';
import { buildApp } from './app';
import { config } from './config';
import { attachWs } from './realtime/hub';

const server = http.createServer(buildApp());
attachWs(server);
server.listen(config.port, () => {
  console.log(`CareLux API listening on :${config.port} (${config.env})`);
});
