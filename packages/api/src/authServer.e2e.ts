// E2E ONLY: the api's real login, account and price routes — and nothing else — on their own port,
// so the payments e2e test (packages/payments/e2e) can run while the dev api keeps :3001.
// Deliberately skips the game server: no sockets, no campaign storage, no world-gen resume, so an
// e2e run can never touch dev campaign files. Point it at the test DB (MYSQL_DATABASE).
import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import authRouter from './presentation/routes/AuthRoutes.ts';
import userRouter from './presentation/routes/UserRoutes.ts';
import { productsRouter } from './routes/products.ts';
import { corsOptions, cookieOriginGuard } from './presentation/authCookies.ts';

if (process.env.MYSQL_DATABASE !== 'co_gm_vtt_test') throw new Error('authServer.e2e must run against co_gm_vtt_test');

const app = express();
app.use(cors(corsOptions));
app.use(cookieParser());
app.use(cookieOriginGuard);
app.use(express.json());
app.use('/api', authRouter);
app.use('/api', userRouter);
app.use('/api/products', productsRouter);

const port = Number(process.env.API_PORT) || 3101;
app.listen(port, () => console.log(`e2e auth api on :${port}`));
