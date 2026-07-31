const mongoose = require('mongoose');

const expenseSchema = new mongoose.Schema({
  description: {
    type: String,
    required: [true, 'Please add a description'],
    trim: true,
    maxlength: [200, 'Description cannot be more than 200 characters']
  },
  amount: {
    type: Number,
    required: [true, 'Please add the expense amount'],
    min: [0, 'Amount cannot be negative']
  },
  category: {
    type: String,
    required: [true, 'Please select a category'],
    enum: ['Travel', 'Food', 'Office Supplies', 'Software', 'Marketing', 'Miscellaneous']
  },
  remarks: {
    type: String,
    trim: true,
    maxlength: [500, 'Remarks cannot be more than 500 characters']
  },
  paidBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'Please specify who paid']
  },
  splitBetween: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  splitAmount: {
    type: Number,
    default: 0
  },
  date: {
    type: Date,
    default: Date.now
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  isActive: {
    type: Boolean,
    default: true
  }
}, {
  timestamps: true
});

// Calculate split amount before saving
expenseSchema.pre('save', function(next) {
  if (this.splitBetween && this.splitBetween.length > 0) {
    this.splitAmount = this.amount / this.splitBetween.length;
  }
  next();
});

// Ensure splitBetween has at least one person
expenseSchema.pre('validate', function(next) {
  if (!this.splitBetween || this.splitBetween.length === 0) {
    this.invalidate('splitBetween', 'At least one person must be selected for splitting');
  }
  next();
});

module.exports = mongoose.model('Expense', expenseSchema);
