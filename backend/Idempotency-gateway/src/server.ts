import dotenv from 'dotenv';
import { createApp } from './app';

dotenv.config();

const PORT = parseInt(process.env.PORT || '3000', 10);
const app = createApp();

const server = app.listen(PORT, () => {
  console.log(`====================================================`);
  console.log(` FinSafe Idempotency Gateway running on port ${PORT}`);
  console.log(` Endpoint: POST http://localhost:${PORT}/process-payment`);
  console.log(` Health:   GET  http://localhost:${PORT}/health`);
  console.log(`====================================================`);
});

// Graceful shutdown handling
const shutdown = () => {
  console.log('\nGracefully shutting down FinSafe Gateway...');
  server.close(() => {
    console.log('Server closed. Goodbye!');
    process.exit(0);
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
