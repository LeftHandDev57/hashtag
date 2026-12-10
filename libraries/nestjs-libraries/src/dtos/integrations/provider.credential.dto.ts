import { IsOptional, IsString, Length, Matches } from 'class-validator';

export class ProviderCredentialDto {
  @IsString()
  @Length(1, 200)
  @Matches(/^[\w.:-]+$/, { message: 'The app id has unexpected characters' })
  clientId: string;

  // empty keeps the saved secret
  @IsOptional()
  @IsString()
  @Length(0, 500)
  @Matches(/^[\x21-\x7e]*$/, {
    message: 'The app secret has unexpected characters',
  })
  clientSecret?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[\w-]{0,100}$/, {
    message: 'The configuration id has unexpected characters',
  })
  configId?: string;
}

export class ProviderTokenDto {
  @IsString()
  @Length(20, 4000)
  @Matches(/^[\w.|-]+$/, { message: 'This does not look like a token' })
  token: string;
}
