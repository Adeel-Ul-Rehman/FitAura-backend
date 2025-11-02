import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function seedAdmins() {
  try {
    // Define admin credentials
    const admins = [
      {
        email: 'adeelaj555@admin.com',
        password: 'Adeel*555',
        name: 'Adeel',
      },
      {
        email: 'uzairawam786@admin.com',
        password: 'uzair*786',
        name: 'Uzair',
      },
    ];

    for (const admin of admins) {
      // Check if admin already exists
      const existingAdmin = await prisma.admin.findUnique({
        where: { email: admin.email },
      });

      // Hash the password
      const hashedPassword = await bcrypt.hash(admin.password, 10);

      if (existingAdmin) {
        // Update existing admin's password and name
        await prisma.admin.update({
          where: { email: admin.email },
          data: {
            password: hashedPassword,
            name: admin.name,
          },
        });
        console.log(`Updated admin: ${admin.email}`);
      } else {
        // Create new admin
        await prisma.admin.create({
          data: {
            email: admin.email,
            password: hashedPassword,
            name: admin.name,
            resetOtp: '', // Explicitly set default values
            resetOtpExpireAt: 0,
          },
        });
        console.log(`Created admin: ${admin.email}`);
      }
    }

    console.log('Admin credentials seeded successfully.');
  } catch (error) {
    console.error('Error seeding admins:', error.message, error.stack);
  } finally {
    await prisma.$disconnect();
  }
}

// Run the script
seedAdmins();