const mongoose = require('mongoose');

const serviceSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Service name is required'],
    unique: true,
    trim: true,
    maxLength: [100, 'Service name cannot exceed 100 characters']
  },
  code: {
    type: String,
    required: [true, 'Service code is required'],
    unique: true,
    uppercase: true,
    trim: true
  },
  description: {
    type: String,
    trim: true
  },
  basePrice: {
    type: Number,
    default: 0
  },
  priceUnit: {
    type: String,
    enum: ['hour', 'day', 'project', 'month'],
    default: 'hour'
  },
  category: {
    type: String,
    trim: true
  },
  isActive: {
    type: Boolean,
    default: true
  },
  icon: {
    type: String,
    default: 'code'
  },
  color: {
    type: String,
    default: '#0a1f3f'
  }
}, {
  timestamps: true
});

module.exports = mongoose.model('Service', serviceSchema);
