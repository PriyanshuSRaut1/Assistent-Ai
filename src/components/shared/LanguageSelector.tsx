import React, { useState } from 'react';

// Enhanced language support with MySQL, Pandas, and many more
export interface Language {
  id: string;
  name: string;
  category: string;
  description?: string;
  keywords?: string[];
}

export const SUPPORTED_LANGUAGES: Language[] = [
  // Programming Languages
  { id: 'python', name: 'Python', category: 'Programming', description: 'High-level programming language' },
  { id: 'javascript', name: 'JavaScript', category: 'Programming', description: 'Dynamic web programming language' },
  { id: 'java', name: 'Java', category: 'Programming', description: 'Object-oriented programming language' },
  { id: 'golang', name: 'Go', category: 'Programming', description: 'Google programming language' },
  { id: 'cpp', name: 'C++', category: 'Programming', description: 'System programming language' },
  { id: 'swift', name: 'Swift', category: 'Programming', description: 'Apple programming language' },
  { id: 'kotlin', name: 'Kotlin', category: 'Programming', description: 'Modern JVM language' },
  { id: 'ruby', name: 'Ruby', category: 'Programming', description: 'Dynamic programming language' },
  
  // Databases and Data
  { id: 'sql', name: 'SQL', category: 'Database', description: 'Structured Query Language' },
  { id: 'mysql', name: 'MySQL', category: 'Database', description: 'Popular open-source relational database' },
  { id: 'postgresql', name: 'PostgreSQL', category: 'Database', description: 'Advanced relational database' },
  { id: 'mongodb', name: 'MongoDB', category: 'Database', description: 'NoSQL document database' },
  { id: 'pandas', name: 'Pandas', category: 'Data Science', description: 'Python data manipulation library' },
];

interface LanguageSelectorProps {
  selectedLanguage?: string;
  onLanguageChange?: (language: string) => void;
  showCategories?: boolean;
}

export default function EnhancedLanguageSelector({ 
  selectedLanguage, 
  onLanguageChange,
  showCategories = true 
}: LanguageSelectorProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);

  const categories = [...new Set(SUPPORTED_LANGUAGES.map(lang => lang.category))];
  
  const filteredLanguages = SUPPORTED_LANGUAGES.filter(lang => {
    const matchesSearch = lang.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                         lang.description?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesCategory = !selectedCategory || lang.category === selectedCategory;
    return matchesSearch && matchesCategory;
  });

  return (
    <div className="language-selector p-4">
      {/* Search Input */}
      <div className="mb-4">
        <input
          type="text"
          placeholder="Search languages and technologies..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      {/* Category Filter */}
      {showCategories && (
        <div className="mb-6">
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setSelectedCategory(null)}
              className={`px-4 py-2 rounded-full text-sm transition-colors ${
                !selectedCategory 
                  ? 'bg-blue-500 text-white' 
                  : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
              }`}
            >
              All
            </button>
            {categories.map(category => (
              <button
                key={category}
                onClick={() => setSelectedCategory(category)}
                className={`px-4 py-2 rounded-full text-sm transition-colors ${
                  selectedCategory === category
                    ? 'bg-blue-500 text-white'
                    : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
                }`}
              >
                {category}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Language Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 max-h-96 overflow-y-auto">
        {filteredLanguages.map(language => (
          <button
            key={language.id}
            onClick={() => onLanguageChange?.(language.id)}
            className={`p-3 rounded-lg border text-left transition-all hover:shadow-md ${
              selectedLanguage === language.id
                ? 'border-blue-500 bg-blue-50 text-blue-700'
                : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
            }`}
          >
            <div className="font-semibold text-sm mb-1">{language.name}</div>
            <div className="text-xs text-gray-500 mb-1">{language.category}</div>
            {language.description && (
              <div className="text-xs text-gray-600">{language.description}</div>
            )}
          </button>
        ))}
      </div>

      {/* No Results */}
      {filteredLanguages.length === 0 && (
        <div className="text-center py-8 text-gray-500">
          <div className="mb-2">No languages found</div>
          <div className="text-sm">Try adjusting your search or category filter</div>
        </div>
      )}
    </div>
  );
}

// Legacy support for the original interface
interface OriginalLanguageSelectorProps {
  currentLanguage: string
  setLanguage: (language: string) => void
}

export const LanguageSelector: React.FC<OriginalLanguageSelectorProps> = ({
  currentLanguage,
  setLanguage
}) => {
  return (
    <div className="mb-3 px-2 space-y-1 language-selector-area">
      <div className="flex items-center justify-between text-[13px] font-medium text-white/90">
        <span>Language</span>
        <select
          value={currentLanguage}
          onChange={(e) => setLanguage(e.target.value)}
          className="bg-black/80 text-white/90 rounded px-2 py-1 text-sm outline-none border border-white/10 focus:border-white/20"
        >
          <option value="python" className="bg-black text-white">Python</option>
          <option value="javascript" className="bg-black text-white">JavaScript</option>
          <option value="java" className="bg-black text-white">Java</option>
          <option value="golang" className="bg-black text-white">Go</option>
          <option value="cpp" className="bg-black text-white">C++</option>
          <option value="swift" className="bg-black text-white">Swift</option>
          <option value="kotlin" className="bg-black text-white">Kotlin</option>
          <option value="ruby" className="bg-black text-white">Ruby</option>
          <option value="sql" className="bg-black text-white">SQL</option>
          <option value="mysql" className="bg-black text-white">MySQL</option>
          <option value="postgresql" className="bg-black text-white">PostgreSQL</option>
          <option value="pandas" className="bg-black text-white">Pandas</option>
          <option value="mongodb" className="bg-black text-white">MongoDB</option>
        </select>
      </div>
    </div>
  )
}
