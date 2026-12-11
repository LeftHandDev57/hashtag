import {
  IsBoolean,
  IsDefined,
  IsEmail,
  IsIn,
  IsString,
} from 'class-validator';

export class AddTeamMemberDto {
  // haSHtag: an invite only joins the person it was sent to, so it always
  // names their address (also when the link is only copied)
  @IsDefined()
  @IsEmail()
  email: string;

  @IsString()
  @IsIn(['USER', 'ADMIN'])
  role: string;

  @IsDefined()
  @IsBoolean()
  sendEmail: boolean;
}
