import 'reflect-metadata';
import { randomBytes } from 'node:crypto';

// a throwaway key for the tests' EncryptionService, never a real one
process.env.ENCRYPTION_PROVIDER = 'local';
process.env.ENCRYPTION_KEY = randomBytes(32).toString('base64');
process.env.FRONTEND_URL = 'https://hashtag.example';
// signs the test sessions only
process.env.JWT_SECRET = randomBytes(32).toString('hex');
// the install-wide Meta keys of upstream Postiz: haSHtag must never use them
process.env.FACEBOOK_APP_ID = 'ENV-APP-ID-MUST-NOT-BE-USED';
process.env.FACEBOOK_APP_SECRET = 'env-secret-must-not-be-used';
delete process.env.STRIPE_PUBLISHABLE_KEY;
