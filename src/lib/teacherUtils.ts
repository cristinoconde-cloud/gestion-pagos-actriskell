import { AuthUser, Teacher, UserRole } from '../types';

export function resolveCurrentTeacher(params: {
  currentRole?: UserRole | null;
  currentUser?: Pick<AuthUser, 'teacherId' | 'email'> | null;
  currentTeacherId?: string;
  teachers: Teacher[];
}): Teacher | undefined {
  const { currentRole, currentUser, currentTeacherId, teachers } = params;
  const normalizedEmail = (currentUser?.email || '').trim().toLowerCase();

  const matchedUserTeacher =
    currentRole !== UserRole.Admin && currentUser
      ? teachers.find(
          item =>
            (currentUser.teacherId && item.id === currentUser.teacherId) ||
            (normalizedEmail && item.email.trim().toLowerCase() === normalizedEmail)
        )
      : undefined;

  if (matchedUserTeacher) return matchedUserTeacher;

  if (currentRole === UserRole.Admin && currentTeacherId) {
    return teachers.find(item => item.id === currentTeacherId);
  }

  return undefined;
}
