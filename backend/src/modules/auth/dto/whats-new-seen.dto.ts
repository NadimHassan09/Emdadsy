import { IsString, Matches } from 'class-validator';

export class WhatsNewSeenDto {
  /** The id of the note in frontend/src/data/whats-new.ts. */
  @IsString()
  @Matches(/^[a-z0-9-]{1,64}$/)
  id!: string;
}
