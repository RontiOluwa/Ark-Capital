import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  for (const name of ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'WEB_ORIGIN']) {
    if (!process.env[name]) throw new Error(`Missing required setting: ${name}`);
  }
  const app = await NestFactory.create(AppModule, { cors: { origin: process.env.WEB_ORIGIN } });
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? 3101), process.env.HOST ?? '127.0.0.1');
}

void bootstrap().catch((error: unknown) => {
  Logger.error(error);
  process.exitCode = 1;
});
