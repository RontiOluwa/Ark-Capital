import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createClient } from '@supabase/supabase-js';

@Injectable()
export class AuthService {
  async clientFor(authorization?: string) {
    const token = /^Bearer ([^\s]+)$/i.exec(authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException();

    // Forward the verified user's token so PostgreSQL enforces their row policies.
    const supabase = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_PUBLISHABLE_KEY!,
      {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { headers: { Authorization: `Bearer ${token}` } },
      },
    );
    const { error } = await supabase.auth.getUser(token);
    if (error) {
      if (!error.status || error.status >= 500) {
        throw new ServiceUnavailableException('Sign-in verification is temporarily unavailable.');
      }
      throw new UnauthorizedException();
    }
    return supabase;
  }
}
