export interface CreateUserCommand {
  // password path
  firstName?: string;
  lastName?: string;
  email?: string;
  password?: string;
  // google path
  googleCode?: string;
  scope?: string;
}
