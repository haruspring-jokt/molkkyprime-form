import { createServer } from 'node:http';
import { handleRequest } from './server.js';

const port = Number(process.env.PORT || 8080);
createServer(handleRequest).listen(port, () => console.log(`http://localhost:${port}`));
