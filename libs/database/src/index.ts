// Data Source
export * from './data-source';
export * from './typeorm-config';

// Base Entity
export * from './entities/base.entity';

// Entities - M2: Identity Service
export * from './entities/role.entity';
export * from './entities/user.entity';

// Entities - M3: Theatre Service
export * from './entities/theatre.entity';
export * from './entities/theatre-admin.entity';
export * from './entities/screen.entity';
export * from './entities/seat.entity';

// Entities - M4: Movie Service
export * from './entities/movie.entity';
export * from './entities/movie-image.entity';
export * from './entities/movie-request.entity';

// Entities - M5: Show Service
export * from './entities/show.entity';
export * from './entities/show-price.entity';

// Entities - M6: Booking Service
export * from './entities/booking.entity';
export * from './entities/booking-seat.entity';
export * from './entities/seat-hold.entity';

// Entities - M7: Payment Service
export * from './entities/payment.entity';
export * from './entities/payment-event.entity';

// Enums
export * from './enums';

// Domain rules
export * from './domain/booking-transitions';

// Maintenance
export * from './repair/seat-conflicts';

// Database errors
export * from './errors/duplicate-key';
